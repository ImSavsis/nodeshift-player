package main

import (
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
)

func (s *Server) social(w http.ResponseWriter, u *Account) {
	var all, monthly []Listener
	month := time.Now().UTC().Format("2006-01")
	for _, user := range s.Users {
		policy, shared := user.Library.Privacy["stats"]
		if u != user && (!shared || policy == 2 || policy == 1 && !slices.Contains(user.Friends, u.Name)) {
			continue
		}
		if user.Total.Count > 0 {
			all = append(all, Listener{user.Name, user.Total})
		}
		if user.MonthKey == month && user.Month.Count > 0 {
			monthly = append(monthly, Listener{user.Name, user.Month})
		}
	}
	rank := func(items []Listener) []Listener {
		slices.SortFunc(items, func(a, b Listener) int {
			if a.Seconds == b.Seconds {
				return strings.Compare(a.Name, b.Name)
			}
			return b.Seconds - a.Seconds
		})
		return items[:min(len(items), 50)]
	}
	var messages []Message
	for _, m := range s.Messages {
		if m.Room == "" || slices.ContainsFunc(s.Rooms, func(r Room) bool { return r.Name == m.Room && slices.Contains(r.Members, u.Name) }) {
			messages = append(messages, m)
		}
	}
	_, shared := s.sharedAccess(u)
	ok(w, map[string]any{"shared": shared, "all": rank(all), "monthly": rank(monthly), "messages": messages, "friends": u.Friends, "requests": u.Requests, "rooms": s.Rooms, "themes": s.Themes})
}
func (s *Server) act(w http.ResponseWriter, u *Account, a Action) {
	v := strings.TrimSpace(a.Value)
	if len(v) == 0 || len(v) > 1000 {
		bad(w, 400, "Проверьте длину текста")
		return
	}
	room := slices.IndexFunc(s.Rooms, func(r Room) bool { return r.Name == a.Room })
	switch a.Kind {
	case "listen":
		seconds, err := strconv.Atoi(v)
		if err != nil || seconds < 1 || seconds > 86400 {
			bad(w, 400, "Неверная длительность")
			return
		}
		month := time.Now().UTC().Format("2006-01")
		if u.MonthKey != month {
			u.MonthKey = month
			u.Month = Totals{}
		}
		u.Total.Count++
		u.Total.Seconds += seconds
		u.Month.Count++
		u.Month.Seconds += seconds
		if s.commit(w) {
			ok(w, true)
		}
		return
	case "message":
		if a.Room != "" && (room < 0 || !slices.Contains(s.Rooms[room].Members, u.Name)) {
			bad(w, 403, "Войдите в комнату")
			return
		}
		s.Messages = append(s.Messages, Message{u.Name, v, a.Room, time.Now().UnixMilli()})
		if len(s.Messages) > 500 {
			s.Messages = s.Messages[1:]
		}
	case "create":
		if len(v) > 96 || len(s.Rooms) >= 100 || slices.ContainsFunc(s.Rooms, func(r Room) bool { return r.Name == v }) {
			bad(w, 400, "Выберите другое название")
			return
		}
		s.Rooms = append(s.Rooms, Room{v, u.Name, []string{u.Name}})
	case "join", "leave":
		if room < 0 {
			bad(w, 404, "Комната закрыта")
			return
		}
		r := &s.Rooms[room]
		idx := slices.Index(r.Members, u.Name)
		if a.Kind == "join" && idx < 0 {
			r.Members = append(r.Members, u.Name)
		}
		if a.Kind == "leave" && idx >= 0 {
			r.Members = slices.Delete(r.Members, idx, idx+1)
			if len(r.Members) == 0 {
				s.Rooms = slices.Delete(s.Rooms, room, room+1)
				s.Messages = slices.DeleteFunc(s.Messages, func(m Message) bool { return m.Room == a.Room })
			} else if r.Owner == u.Name {
				r.Owner = r.Members[0]
			}
		}
	case "unfriend":
		target := s.Users[strings.ToLower(strings.TrimPrefix(v, "@"))]
		if target == nil || !slices.Contains(u.Friends, target.Name) {
			bad(w, 404, "Друг не найден")
			return
		}
		u.Friends = slices.DeleteFunc(u.Friends, func(n string) bool { return n == target.Name })
		target.Friends = slices.DeleteFunc(target.Friends, func(n string) bool { return n == u.Name })
	case "friend", "reject":
		target := s.Users[strings.ToLower(strings.TrimPrefix(v, "@"))]
		if target == nil || target == u {
			bad(w, 404, "Пользователь не найден")
			return
		}
		idx := slices.Index(u.Requests, target.Name)
		if idx >= 0 {
			if a.Kind == "friend" {
				const maxMusicFriends = 5
				for _, member := range []*Account{target, u} {
					if owner, _ := s.sharedAccess(member); owner && len(member.Friends) >= maxMusicFriends {
						bad(w, 409, "В общем каталоге уже шесть участников. Сначала освободите место.")
						return
					}
				}
			}
			u.Requests = slices.Delete(u.Requests, idx, idx+1)
			if a.Kind == "friend" {
				u.Friends = append(u.Friends, target.Name)
				target.Friends = append(target.Friends, u.Name)
			}
		} else if a.Kind == "friend" && !slices.Contains(target.Requests, u.Name) && !slices.Contains(target.Friends, u.Name) {
			policy := target.Library.Privacy["requests"]
			if policy == 2 || policy == 1 && !slices.ContainsFunc(u.Friends, func(f string) bool { return slices.Contains(target.Friends, f) }) {
				bad(w, 403, "Пользователь ограничил заявки")
				return
			}
			target.Requests = append(target.Requests, u.Name)
		}
	case "publish":
		if len(v) > 96 || len(s.Themes) >= 500 || !slices.Contains([]string{"Neutral", "AMOLED", "Crimson", "Nord", "Под трек"}, a.Room) {
			bad(w, 400, "Проверьте название и палитру")
			return
		}
		s.Themes = append(s.Themes, Theme{v, u.Name, a.Room, 0})
	case "install":
		for i, t := range s.Themes {
			if t.Name == v && t.Author == a.Room {
				s.Themes[i].Downloads++
				break
			}
		}
	default:
		bad(w, 400, "Неизвестное действие")
		return
	}
	if s.commit(w) {
		s.social(w, u)
	}
}
