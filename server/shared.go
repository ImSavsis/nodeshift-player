package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

const (
	maxSharedInput    = 90 << 20
	maxSharedTracks   = 1000
	maxSharedDuration = time.Hour
	streamLifetime    = 2 * time.Hour
	encodeTimeout     = 2 * time.Minute
)

var encodingSlot = make(chan struct{}, 1)

type streamAccess struct {
	TrackID, SessionKey string
	Expires             time.Time
}

func (s *Server) newStream(id, key string) string {
	if s.streams == nil {
		s.streams = make(map[string]streamAccess)
	}
	now := time.Now()
	for hash, v := range s.streams {
		if now.After(v.Expires) {
			delete(s.streams, hash)
		}
	}
	ticket := token()
	s.streams[digest(ticket)] = streamAccess{id, key, now.Add(streamLifetime)}
	return ticket
}
func sharedID(u *Account) string {
	if u.Identity != "" {
		return u.Identity
	}
	return u.StorageID
}

type SharedTrack struct {
	Track
	Format     string
	SampleRate int
	Bits       int
	Duration   float64 `json:"duration"`
}

func (s *Server) sharedAccess(u *Account) (owner, allowed bool) {
	id := os.Getenv("NODESHIFT_SHARED_OWNER")
	if id == "" || u == nil {
		return false, false
	}
	if sharedID(u) == id {
		return true, true
	}
	for _, name := range u.Friends {
		if other := s.Users[name]; other != nil && sharedID(other) == id && slices.Contains(other.Friends, u.Name) {
			return false, true
		}
	}
	return false, false
}

func (s *Server) sharedPath(id, format string) string {
	ext := ".mp3"
	if format == "FLAC" {
		ext = ".flac"
	}
	return filepath.Join(filepath.Dir(s.path), "shared", strings.TrimPrefix(id, "ns:")+ext)
}

// A short-lived, track-specific URL lets the audio element seek without exposing an account token.
func (s *Server) serveShared(w http.ResponseWriter, r *http.Request, id string) {
	s.Lock()
	access, found := s.streams[digest(r.URL.Query().Get("ticket"))]
	session := s.sessions[access.SessionKey]
	_, allowed := s.sharedAccess(s.Users[session.User])
	i := slices.IndexFunc(s.Shared, func(t SharedTrack) bool { return t.ID == id })
	var format string
	if i >= 0 {
		format = s.Shared[i].Format
	}
	s.Unlock()
	now := time.Now()
	if i < 0 || !found || !allowed || now.After(session.Until) || now.After(access.Expires) || access.TrackID != id || !strings.HasPrefix(id, "ns:") || !validID.MatchString(id) {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	mime := "audio/mpeg"
	if format == "FLAC" {
		mime = "audio/flac"
	}
	w.Header().Set("Content-Type", mime)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	http.ServeFile(w, r, s.sharedPath(id, format))
}

func (s *Server) sharedRoute(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	key := digest(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
	s.Lock()
	session := s.sessions[key]
	u := s.Users[session.User]
	if u == nil || time.Now().After(session.Until) {
		s.Unlock()
		bad(w, 401, "Войдите в аккаунт")
		return
	}
	owner, allowed := s.sharedAccess(u)
	if !allowed {
		s.Unlock()
		bad(w, 403, "Доступ только для участников каталога")
		return
	}
	if r.Method == "POST" && q.Get("shared") == "upload" && owner {
		s.Unlock()
		s.importShared(w, r, key)
		return
	}
	defer s.Unlock()
	id := q.Get("id")
	i := slices.IndexFunc(s.Shared, func(t SharedTrack) bool { return t.ID == id })
	switch r.Method + " " + q.Get("shared") {
	case "GET access":
		w.WriteHeader(http.StatusNoContent)
	case "GET list":
		ok(w, map[string]any{"owner": owner, "tracks": s.Shared})
	case "GET play":
		if i < 0 {
			http.NotFound(w, r)
			return
		}
		ok(w, s.newStream(id, key))
	case "DELETE remove":
		if !owner {
			bad(w, 403, "Нет доступа")
			return
		}
		if i < 0 {
			http.NotFound(w, r)
			return
		}
		format := s.Shared[i].Format
		s.Shared = slices.Delete(s.Shared, i, i+1)
		for hash, v := range s.streams {
			if v.TrackID == id {
				delete(s.streams, hash)
			}
		}
		if !s.commit(w) {
			return
		}
		if err := os.Remove(s.sharedPath(id, format)); err != nil && !os.IsNotExist(err) {
			bad(w, 500, "Не удалось удалить аудиофайл")
			return
		}
		ok(w, true)
	default:
		bad(w, 403, "Нет доступа")
	}
}

func probeDuration(ctx context.Context, filename string) (float64, error) {
	output, err := exec.CommandContext(ctx, "ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=bit_rate,duration", "-of", "json", filename).Output()
	if err != nil {
		return 0, err
	}
	var info struct {
		Streams []struct {
			Duration string
			BitRate  string `json:"bit_rate"`
		}
	}
	if err = json.Unmarshal(output, &info); err != nil {
		return 0, err
	}
	if len(info.Streams) == 0 || info.Streams[0].BitRate != "128000" {
		return 0, os.ErrInvalid
	}
	return strconv.ParseFloat(info.Streams[0].Duration, 64)
}

// Read native FLAC STREAMINFO and validate the full audio before keeping the original bytes.
func checkFLAC(ctx context.Context, input string, tr *SharedTrack) (bool, error) {
	f, err := os.Open(input)
	if err != nil {
		return false, err
	}
	defer f.Close()
	var buf [42]byte
	if _, err = io.ReadFull(f, buf[:]); err != nil || string(buf[:4]) != "fLaC" {
		return false, nil
	}
	if buf[4]&127 != 0 || buf[5] != 0 || buf[6] != 0 || buf[7] != 34 {
		return true, os.ErrInvalid
	}
	tr.Format = "FLAC"
	tr.SampleRate = int(buf[18])<<12 | int(buf[19])<<4 | int(buf[20])>>4
	tr.Bits = 1 + int(buf[20]&1)<<4 + int(buf[21]>>4)
	if tr.SampleRate <= 0 || tr.Bits < 4 || tr.Bits > 32 {
		return true, os.ErrInvalid
	}
	progress, err := exec.CommandContext(ctx, "ffmpeg", "-v", "error", "-nostdin", "-xerror", "-protocol_whitelist", "file", "-f", "flac", "-i", input, "-map", "0:a:0", "-t", strconv.Itoa(int(maxSharedDuration.Seconds())+2), "-progress", "pipe:1", "-f", "null", "-").Output()
	if err != nil {
		return true, err
	}
	for _, line := range strings.Split(string(progress), "\n") {
		if val, ok := strings.CutPrefix(strings.TrimSpace(line), "out_time_us="); ok {
			if us, e := strconv.ParseInt(val, 10, 64); e == nil {
				tr.Duration = float64(us) / 1e6
			}
		}
	}
	return true, nil
}

func (s *Server) importShared(w http.ResponseWriter, r *http.Request, key string) {
	q := r.URL.Query()
	tr := SharedTrack{Track: Track{Title: strings.TrimSpace(q.Get("title")), Artist: strings.TrimSpace(q.Get("artist")), Album: strings.TrimSpace(q.Get("album"))}}
	if tr.Title == "" || tr.Artist == "" || len(tr.Title)+len(tr.Artist)+len(tr.Album) > 900 {
		bad(w, 400, "Проверьте название и исполнителя")
		return
	}
	select {
	case encodingSlot <- struct{}{}:
		defer func() { <-encodingSlot }()
	default:
		bad(w, 429, "Дождитесь обработки предыдущей записи")
		return
	}
	dir := filepath.Dir(s.sharedPath("", ""))
	if err := os.MkdirAll(dir, 0700); err != nil {
		bad(w, 500, "Каталог недоступен")
		return
	}
	temp, err := os.CreateTemp(dir, "import-*")
	if err != nil {
		bad(w, 500, "Нет места для загрузки")
		return
	}
	input := temp.Name()
	defer os.Remove(input)
	h := sha256.New()
	_, err = io.Copy(io.MultiWriter(temp, h), http.MaxBytesReader(w, r.Body, maxSharedInput))
	closeErr := temp.Close()
	if err != nil || closeErr != nil {
		bad(w, 413, "Ошибка загрузки. Лимит файла 90 МБ")
		return
	}
	tr.ID = "ns:" + hex.EncodeToString(h.Sum(nil))[:24]
	s.Lock()
	for _, v := range s.Shared {
		if v.ID == tr.ID {
			s.Unlock()
			ok(w, v)
			return
		}
	}
	count := len(s.Shared)
	s.Unlock()
	if count >= maxSharedTracks {
		bad(w, 409, "Каталог заполнен")
		return
	}
	output := input + ".mp3"
	defer os.Remove(output)
	ctx, cancel := context.WithTimeout(r.Context(), encodeTimeout)
	defer cancel()
	isFLAC, err := checkFLAC(ctx, input, &tr)
	if err != nil {
		bad(w, 422, "Файл FLAC повреждён или недоступен")
		return
	}
	if isFLAC {
		output = input
	} else {
		tr.Format = "MP3"
		// Reject playlists and remote inputs. Conversion happens once, before publication.
		cmd := exec.CommandContext(ctx, "ffmpeg", "-v", "error", "-nostdin", "-xerror", "-protocol_whitelist", "file", "-format_whitelist", "mp3,flac,wav,mov,ogg,aac", "-i", input, "-map", "0:a:0", "-t", strconv.Itoa(int(maxSharedDuration.Seconds())+2), "-map_metadata", "-1", "-map_chapters", "-1", "-vn", "-ac", "2", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "128k", "-threads", "1", output)
		if err = cmd.Run(); err != nil {
			bad(w, 422, "Не удалось прочитать аудиофайл целиком")
			return
		}
		tr.Duration, err = probeDuration(ctx, output)
	}
	if err != nil || !(tr.Duration > 0 && tr.Duration <= maxSharedDuration.Seconds()) {
		bad(w, 422, "Нужна запись длительностью до часа")
		return
	}
	s.Lock()
	defer s.Unlock()
	session := s.sessions[key]
	if owner, _ := s.sharedAccess(s.Users[session.User]); !owner || time.Now().After(session.Until) {
		bad(w, 403, "Войдите снова")
		return
	}
	dest := s.sharedPath(tr.ID, tr.Format)
	if err = os.Rename(output, dest); err != nil {
		bad(w, 500, "Не удалось сохранить запись")
		return
	}
	s.Shared = append([]SharedTrack{tr}, s.Shared...)
	if !s.commit(w) {
		os.Remove(dest)
		return
	}
	ok(w, tr)
}
