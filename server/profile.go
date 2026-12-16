package main

import (
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

const maxMedia = 16 << 20
const maxProfileStorage = 256 << 20

var mediaID = regexp.MustCompile("^[a-f0-9]{64}\\.(gif|webp|jpg|png|mp4|webm)$")
var hexColor = regexp.MustCompile("^#[a-fA-F0-9]{6}$")
var kinds = map[string]string{"image/gif": "gif", "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png", "video/mp4": "mp4", "video/webm": "webm"}

type Frame struct {
	ID         string
	X, Y, Zoom float64
}
type Profile struct {
	Display, Bio, Status, Accent, Background string
	Avatar, Header, Artwork                  Frame
	Align, Shape, Size, Shade, Radius        int
	Visible                                  bool
}

func (s *Server) profilePath() string { return filepath.Join(filepath.Dir(s.path), "profiles") }
func (s *Server) assetRoute(w http.ResponseWriter, r *http.Request) bool {
	if strings.HasPrefix(r.URL.Path, "/media/profiles/") && (r.Method == "GET" || r.Method == "HEAD") {
		id := strings.TrimPrefix(r.URL.Path, "/media/profiles/")
		if !mediaID.MatchString(id) {
			http.NotFound(w, r)
			return true
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		http.ServeFile(w, r, filepath.Join(s.profilePath(), id))
		return true
	}
	if r.Method != "POST" || r.URL.Path != "/upload" {
		return false
	}
	key := digest(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
	s.Lock()
	session := s.sessions[key]
	u := s.Users[session.User]
	var prefix string
	if u != nil {
		prefix = u.mediaPrefix()
	}
	s.Unlock()
	if u == nil || session.User == "" || time.Now().After(session.Until) {
		bad(w, 401, "Войдите в аккаунт")
		return true
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxMedia))
	if err != nil {
		bad(w, 413, "Размер файла до 16 МБ")
		return true
	}
	ext, allowed := kinds[http.DetectContentType(data)]
	if !allowed {
		bad(w, 415, "Нужна картинка, GIF, MP4 или WebM")
		return true
	}
	dir := s.profilePath()
	if os.MkdirAll(dir, 0700) != nil {
		bad(w, 500, "Нет доступа к хранилищу")
		return true
	}
	id := prefix + digest(string(data))[:48] + "." + ext
	s.Lock()
	defer s.Unlock()
	dest := filepath.Join(dir, id)
	if _, err := os.Stat(dest); err == nil {
		ok(w, id)
		return true
	}
	matches, _ := filepath.Glob(filepath.Join(dir, prefix+"*"))
	var used int64
	for _, f := range matches {
		if info, e := os.Stat(f); e == nil {
			used += info.Size()
		}
	}
	if used+int64(len(data)) > maxProfileStorage {
		bad(w, 413, "Лимит профиля 256 МБ")
		return true
	}
	if err = os.WriteFile(dest+".tmp", data, 0600); err == nil {
		err = os.Rename(dest+".tmp", dest)
	}
	if err != nil {
		bad(w, 500, "Не удалось сохранить файл")
		return true
	}
	ok(w, id)
	return true
}
func (s *Server) saveProfile(w http.ResponseWriter, r *http.Request, u *Account) {
	var p Profile
	if !read(w, r, &p) {
		return
	}
	if len([]rune(p.Display)) > 40 || len([]rune(p.Status)) > 80 || len([]rune(p.Bio)) > 400 || !hexColor.MatchString(p.Accent) || !hexColor.MatchString(p.Background) || p.Align < 0 || p.Align > 2 || p.Shape < 0 || p.Shape > 2 || p.Size < 80 || p.Size > 160 || p.Shade < 0 || p.Shade > 90 || p.Radius < 0 || p.Radius > 40 {
		bad(w, 400, "Проверьте параметры профиля")
		return
	}
	for _, f := range []Frame{p.Avatar, p.Header, p.Artwork} {
		if f.ID == "" {
			continue
		}
		if !mediaID.MatchString(f.ID) || !strings.HasPrefix(f.ID, u.mediaPrefix()) || f.X < 0 || f.X > 100 || f.Y < 0 || f.Y > 100 || f.Zoom < 1 || f.Zoom > 4 {
			bad(w, 400, "Неверная область кадрирования")
			return
		}
		if _, err := os.Stat(filepath.Join(s.profilePath(), f.ID)); err != nil {
			bad(w, 404, "Файл не найден")
			return
		}
	}
	u.Profile = p
	if s.commit(w) {
		ok(w, p)
	}
}
func (s *Server) showProfile(w http.ResponseWriter, r *http.Request, u *Account) {
	other := s.Users[r.URL.Query().Get("name")]
	if other == nil || other != u && !other.Profile.Visible {
		bad(w, 404, "Профиль закрыт")
		return
	}
	ok(w, other.Profile)
}
