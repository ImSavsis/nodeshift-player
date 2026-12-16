package main

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/mail"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

const (
	maxRequest  = 2 << 20
	rounds      = 600000
	sessionLife = 24 * time.Hour
)

type Track struct{ ID, Title, Artist, Album string }
type Playlist struct {
	Name string
	IDs  []string
}
type Library struct {
	Revision               int
	Artists, Likes, Albums []string
	Tracks                 []Track
	Lists                  []Playlist
	Privacy                map[string]int
}
type Totals struct{ Count, Seconds int }
type Listener struct {
	Name string
	Totals
}
type Account struct {
	Identity, Provider, StorageID    string
	MediaOwner                       string
	Profile                          Profile
	Total, Month                     Totals
	MonthKey                         string
	Name, Mail, Salt, Hash, Recovery string
	Library                          Library
	Friends, Requests                []string
}

func (u *Account) mediaPrefix() string {
	if u.MediaOwner != "" {
		return u.MediaOwner
	}
	return digest(u.Name)[:16]
}

type Session struct {
	User  string
	Until time.Time
}
type Store struct {
	Shared   []SharedTrack
	Users    map[string]*Account
	Messages []Message
	Rooms    []Room
	Themes   []Theme
}
type Server struct {
	catalog Catalog
	authn   *identityService
	sync.Mutex
	Store
	path     string
	streams  map[string]streamAccess
	sessions map[string]Session
	attempts map[string][]time.Time
}
type Auth struct{ Login, Password, Secret, Mail string }
type Message struct {
	Name, Text, Room string
	At               int64
}
type Room struct {
	Name, Owner string
	Members     []string
}
type Theme struct {
	Name, Author, Palette string
	Downloads             int
}
type Action struct{ Kind, Value, Room string }

var validName = regexp.MustCompile("^[а-яёa-z0-9._-]{3,30}$")
var validHandle = regexp.MustCompile("^[a-z0-9._-]{3,30}$")
var reservedHandles = map[string]bool{"admin": true, "administrator": true, "root": true, "system": true, "support": true, "nodeshift": true, "guest": true, "гость": true, "api": true, "oauth": true, "staff": true, "mod": true, "moderator": true}
var validID = regexp.MustCompile("^(local:[a-f0-9-]{36}|ns:[0-9a-f]{24}|wc:[0-9]{1,14}|dz:[0-9]{1,14}|ref:[0-9]{1,2}|ytm?:[a-zA-Z0-9_-]{11}|sc:[a-zA-Z0-9_-]{1,32}|am:[0-9]{1,14}|au:[a-zA-Z0-9_-]{1,32}|ia:[a-zA-Z0-9._-]{1,80}|jm:[0-9]{1,14}|sp:[a-zA-Z0-9]{1,32}|ym:[0-9]{1,14}|vk:[a-zA-Z0-9_-]{1,32}|bc:[a-zA-Z0-9_-]{1,32})$")

func token() string          { b := make([]byte, 24); rand.Read(b); return hex.EncodeToString(b) }
func digest(s string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(s))) }
func hash(p, salt string) string {
	b, err := pbkdf2.Key(sha256.New, p, []byte(salt), rounds, 32)
	if err != nil {
		return ""
	}
	return hex.EncodeToString(b)
}
func same(a, b string) bool {
	return len(a) > 0 && subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}
func load(path string) (*Server, error) {
	dir := os.Getenv("NODESHIFT_CATALOG")
	if dir == "" {
		dir = filepath.Join(filepath.Dir(path), "catalog")
	}
	s := &Server{catalog: Catalog{dir: dir}, authn: newIdentity(), Store: Store{Users: map[string]*Account{}}, sessions: map[string]Session{}, path: path, attempts: map[string][]time.Time{}}
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	return s, json.Unmarshal(data, &s.Store)
}
func (s *Server) save() error {
	data, err := json.Marshal(s.Store)
	if err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err = os.WriteFile(tmp, data, 0600); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}
func bad(w http.ResponseWriter, code int, msg string) { http.Error(w, msg, code) }
func ok(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}
func read(w http.ResponseWriter, r *http.Request, v any) bool {
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxRequest))
	d.DisallowUnknownFields()
	if d.Decode(v) != nil || d.Decode(&struct{}{}) != io.EOF {
		bad(w, 400, "Некорректные данные")
		return false
	}
	return true
}
func (s *Server) commit(w http.ResponseWriter) bool {
	if err := s.save(); err != nil {
		if old, e := load(s.path); e == nil {
			s.Store = old.Store
		}
		bad(w, 500, "Не удалось сохранить данные")
		return false
	}
	return true
}
func (s *Server) auth(w http.ResponseWriter, r *http.Request, op string) {
	var a Auth
	if !read(w, r, &a) {
		return
	}
	login := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(a.Login)), "@")
	if len(login) > 254 || len(a.Password) > 256 || len(a.Password) < 8 {
		bad(w, 400, "Пароль должен содержать от 8 до 256 байт")
		return
	}
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	now := time.Now()
	recent := []time.Time{}
	for _, t := range s.attempts[ip] {
		if now.Sub(t) < time.Minute {
			recent = append(recent, t)
		}
	}
	if len(recent) >= 12 {
		bad(w, 429, "Повторите через минуту")
		return
	}
	s.attempts[ip] = append(recent, now)
	u := s.Users[login]
	if strings.Contains(login, "@") {
		for _, v := range s.Users {
			if v.Identity == "" && v.Mail == login {
				u = v
				break
			}
		}
	}
	recovery := ""
	switch op {
	case "register":
		if !validName.MatchString(login) || internalHandle.MatchString(login) || reservedHandles[login] {
			bad(w, 400, "Логин от 3 до 30 символов. Используйте буквы, цифры, точку, дефис или _")
			return
		}
		if u != nil {
			bad(w, 409, "Логин занят")
			return
		}
		u = &Account{Name: login, StorageID: "account-" + token()}
		s.Users[login] = u
	case "recover":
		if u == nil || !same(u.Recovery, digest(a.Secret)) {
			bad(w, 401, "Проверьте логин и код восстановления")
			return
		}
	case "login":
		if u == nil || !same(u.Hash, hash(a.Password, u.Salt)) {
			bad(w, 401, "Проверьте логин и пароль")
			return
		}
	}
	if op != "login" {
		recovery = token()
		u.Recovery = digest(recovery)
		u.Salt = token()
		u.Hash = hash(a.Password, u.Salt)
		if !s.commit(w) {
			return
		}
		s.revoke(u.Name)
	}
	s.issue(w, u, recovery)
}
func (s *Server) issue(w http.ResponseWriter, u *Account, recovery string) {
	now := time.Now()
	for k, v := range s.sessions {
		if now.After(v.Until) {
			delete(s.sessions, k)
		}
	}
	session := token()
	s.sessions[digest(session)] = Session{u.Name, now.Add(sessionLife)}
	storageID := u.StorageID
	if storageID == "" {
		storageID = u.Name
	}
	_, shared := s.sharedAccess(u)
	ok(w, map[string]any{"shared": shared, "name": u.Name, "provider": u.Provider, "storageID": storageID, "mail": u.Mail, "token": session, "recovery": recovery, "library": u.Library, "profile": u.Profile, "external": u.Identity != ""})
}
func (s *Server) revoke(name string) {
	for k, v := range s.sessions {
		if v.User == name {
			delete(s.sessions, k)
		}
	}
}
func valid(l Library) bool {
	if len(l.Artists) > 500 || len(l.Lists) > 500 || len(l.Tracks) > 10000 || len(l.Privacy) > 20 {
		return false
	}
	ids := map[string]bool{}
	for _, t := range l.Tracks {
		if !validID.MatchString(t.ID) || t.Title == "" || len(t.Title)+len(t.Artist)+len(t.Album) > 900 || ids[t.ID] {
			return false
		}
		ids[t.ID] = true
	}
	for _, a := range l.Artists {
		if len(a) > 150 {
			return false
		}
	}
	for _, p := range append(l.Lists, Playlist{IDs: l.Likes}, Playlist{IDs: l.Albums}) {
		if len(p.Name) > 180 {
			return false
		}
		for _, id := range p.IDs {
			if !ids[id] {
				return false
			}
		}
	}
	for k, v := range l.Privacy {
		if len(k) > 30 || v < 0 || v > 2 {
			return false
		}
	}
	return true
}
func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	origin := r.Header.Get("Origin")
	if os.Getenv("NODESHIFT_PUBLIC") == "1" && strings.HasSuffix(origin, ":5173") {
		bad(w, 403, "Источник недоступен")
		return
	}
	switch origin {
	case "http://tauri.localhost", "https://tauri.localhost", "tauri://localhost", "http://127.0.0.1:5173", "http://localhost:5173":
		w.Header().Set("Access-Control-Allow-Origin", origin)
	case "":
	default:
		bad(w, 403, "Источник недоступен")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	if r.Method == "OPTIONS" {
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		w.WriteHeader(204)
		return
	}
	if strings.HasPrefix(r.URL.Path, "/music/") || dynGatePath.MatchString(r.URL.Path) {
		s.identity(w, r)
		return
	}
	if r.URL.Path == "/catalog" && r.URL.Query().Has("shared") {
		s.sharedRoute(w, r)
		return
	}
	if s.media(w, r) || s.assetRoute(w, r) {
		return
	}
	s.Lock()
	defer s.Unlock()
	op := strings.TrimPrefix(r.URL.Path, "/")
	if r.Method == "POST" && (op == "login" || op == "register" || op == "recover") {
		if os.Getenv("NODESHIFT_PUBLIC") == "1" {
			bad(w, 403, "Используйте вход NodeShift")
			return
		}
		s.auth(w, r, op)
		return
	}
	key := digest(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
	session := s.sessions[key]
	u := s.Users[session.User]
	if u == nil || time.Now().After(session.Until) {
		bad(w, 401, "Войдите в аккаунт")
		return
	}
	switch r.Method + " " + op {
	case "PUT profile":
		s.saveProfile(w, r, u)
	case "GET profile":
		s.showProfile(w, r, u)
	case "POST logout":
		delete(s.sessions, key)
		ok(w, true)
	case "GET library":
		ok(w, u.Library)
	case "PUT library":
		var l Library
		if !read(w, r, &l) {
			return
		}
		if !valid(l) {
			bad(w, 400, "Проверьте данные медиатеки")
			return
		}
		if l.Revision != u.Library.Revision {
			bad(w, 409, "Медиатека изменилась на другом устройстве. Обновите её.")
			return
		}
		l.Revision++
		u.Library = l
		if s.commit(w) {
			ok(w, l.Revision)
		}
	case "POST account":
		var a Auth
		if !read(w, r, &a) {
			return
		}
		if u.Identity != "" || !same(u.Hash, hash(a.Secret, u.Salt)) {
			bad(w, 403, "Проверьте текущий пароль")
			return
		}
		if a.Password != "" {
			if len(a.Password) < 8 || len(a.Password) > 256 {
				bad(w, 400, "Новый пароль от 8 до 256 байт")
				return
			}
			u.Salt = token()
			u.Hash = hash(a.Password, u.Salt)
			s.revoke(u.Name)
			s.sessions[key] = session
		} else {
			m := strings.ToLower(strings.TrimSpace(a.Mail))
			addr, err := mail.ParseAddress(m)
			if err != nil || addr.Address != m || len(m) > 254 {
				bad(w, 400, "Проверьте почту")
				return
			}
			for _, v := range s.Users {
				if v.Mail == m && v != u {
					bad(w, 409, "Почта уже используется")
					return
				}
			}
			u.Mail = m
		}
		if s.commit(w) {
			ok(w, u.Mail)
		}
	case "GET username":
		candidate := strings.ToLower(strings.TrimPrefix(strings.TrimSpace(r.URL.Query().Get("name")), "@"))
		if !validHandle.MatchString(candidate) {
			ok(w, map[string]any{"available": false, "reason": "invalid"})
			return
		}
		if reservedHandles[candidate] || internalHandle.MatchString(candidate) {
			ok(w, map[string]any{"available": false, "reason": "reserved"})
			return
		}
		if candidate == u.Name {
			ok(w, map[string]any{"available": true, "same": true})
			return
		}
		if s.Users[candidate] != nil {
			ok(w, map[string]any{"available": false, "reason": "taken"})
			return
		}
		ok(w, map[string]any{"available": true})
	case "POST username":
		var req struct{ Name string }
		if !read(w, r, &req) {
			return
		}
		candidate := strings.ToLower(strings.TrimPrefix(strings.TrimSpace(req.Name), "@"))
		if !validHandle.MatchString(candidate) {
			bad(w, 400, "Юзернейм: 3–30 символов (a-z, 0-9, ., _, -)")
			return
		}
		if reservedHandles[candidate] || internalHandle.MatchString(candidate) {
			bad(w, 409, "Этот юзернейм зарезервирован")
			return
		}
		if candidate == u.Name {
			ok(w, map[string]string{"name": u.Name})
			return
		}
		if s.Users[candidate] != nil {
			bad(w, 409, "Юзернейм уже занят")
			return
		}
		s.renameAccount(u, candidate)
		if s.commit(w) {
			ok(w, map[string]string{"name": u.Name})
		}
	case "GET social":
		s.social(w, u)
	case "POST social":
		var a Action
		if read(w, r, &a) {
			s.act(w, u, a)
		}
	default:
		bad(w, 404, "Нет такого запроса")
	}
}
func main() {
	dir := os.Getenv("NODESHIFT_DATA")
	if dir == "" {
		cfg, err := os.UserConfigDir()
		if err != nil {
			log.Fatal(err)
		}
		dir = filepath.Join(cfg, "pw.nodeshift.music", "server")
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		log.Fatal(err)
	}
	s, err := load(filepath.Join(dir, "store.json"))
	if err != nil {
		log.Fatal(err)
	}
	addr := os.Getenv("NODESHIFT_ADDR")
	if addr == "" {
		addr = "127.0.0.1:47681"
	}
	if len(os.Args) > 1 && os.Args[1] == "--child" {
		addr = "127.0.0.1:0"
		go func() { io.Copy(io.Discard, os.Stdin); os.Exit(0) }()
	}
	l, err := net.Listen("tcp", addr)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println("http://" + l.Addr().String())
	srv := http.Server{Handler: s, ReadTimeout: 12 * time.Second, WriteTimeout: encodeTimeout + 30*time.Second, IdleTimeout: 60 * time.Second}
	log.Fatal(srv.Serve(l))
}

// Caller holds the store lock. Storage and profile assets survive public name changes.
func (s *Server) renameAccount(u *Account, candidate string) {
	oldName := u.Name
	if u.StorageID == "" {
		u.StorageID = oldName
	}
	if u.MediaOwner == "" {
		u.MediaOwner = digest(oldName)[:16]
	}
	delete(s.Users, oldName)
	u.Name = candidate
	s.Users[candidate] = u
	for k, sess := range s.sessions {
		if sess.User == oldName {
			sess.User = candidate
			s.sessions[k] = sess
		}
	}
	replaceName := func(list []string) {
		for i, v := range list {
			if v == oldName {
				list[i] = candidate
			}
		}
	}
	for _, other := range s.Users {
		replaceName(other.Friends)
		replaceName(other.Requests)
	}
	for i := range s.Rooms {
		if s.Rooms[i].Owner == oldName {
			s.Rooms[i].Owner = candidate
		}
		replaceName(s.Rooms[i].Members)
	}
	for i := range s.Messages {
		if s.Messages[i].Name == oldName {
			s.Messages[i].Name = candidate
		}
	}
	for i := range s.Themes {
		if s.Themes[i].Author == oldName {
			s.Themes[i].Author = candidate
		}
	}
}
