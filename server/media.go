package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/text/unicode/norm"
)

type Recording struct {
	Track
	Cover, Motion, Lyrics bool
	paths                 map[string]string
}
type Catalog struct {
	sync.Mutex
	dir     string
	updated time.Time
	records map[string]Recording
}

func (c *Catalog) library() map[string]Recording {
	c.Lock()
	defer c.Unlock()
	if c.records != nil && time.Since(c.updated) < 20*time.Second {
		return c.records
	}
	entries, _ := os.ReadDir(c.dir)
	next := map[string]Recording{}
	files := map[string]string{}
	for _, f := range entries {
		if f.Type().IsRegular() {
			files[strings.ToLower(f.Name())] = filepath.Join(c.dir, f.Name())
		}
	}
	for _, f := range entries {
		ext := filepath.Ext(f.Name())
		switch strings.ToLower(ext) {
		case ".mp3", ".ogg", ".flac", ".wav", ".m4a", ".opus", ".aac":
		default:
			continue
		}
		info, err := f.Info()
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		base := strings.TrimSuffix(f.Name(), ext)
		artist, title, found := strings.Cut(base, " - ")
		if !found {
			artist = "NodeShift"
			title = base
		}
		id := "ns:" + digest(f.Name())[:24]
		paths := map[string]string{"audio": filepath.Join(c.dir, f.Name())}
		for kind, exts := range map[string][]string{"cover": {".webp", ".jpg", ".png", ".jpeg", ".gif"}, "motion": {".mp4", ".webm", ".gif", ".animated.webp"}, "lyrics": {".lrc", ".txt"}} {
			for _, ex := range exts {
				if path := files[strings.ToLower(base+ex)]; path != "" {
					paths[kind] = path
					break
				}
			}
		}
		next[id] = Recording{Track: Track{ID: id, Title: title, Artist: artist, Album: ""}, Cover: paths["cover"] != "", Motion: paths["motion"] != "", Lyrics: paths["lyrics"] != "", paths: paths}
	}
	c.records = next
	c.updated = time.Now()
	return next
}
func normal(s string) string {
	return strings.ToLower(norm.NFC.String(strings.Join(strings.Fields(s), " ")))
}
func equals(a, b string) bool { return normal(a) == normal(b) && normal(a) != "" }
func (s *Server) media(w http.ResponseWriter, r *http.Request) bool {
	if r.Method != "GET" && r.Method != "HEAD" {
		return false
	}
	if strings.HasPrefix(r.URL.Path, "/media/tracks/") {
		id, kind, _ := strings.Cut(strings.TrimPrefix(r.URL.Path, "/media/tracks/"), "/")
		if kind == "audio" && r.URL.Query().Has("ticket") {
			s.serveShared(w, r, id)
			return true
		}
		path := s.catalog.library()[id].paths[kind]
		if path == "" {
			http.NotFound(w, r)
			return true
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "public, max-age=3600")
		if kind == "lyrics" {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		}
		http.ServeFile(w, r, path)
		return true
	}
	q := r.URL.Query()
	switch r.URL.Path {
	case "/catalog":
		items := []Recording{}
		for _, v := range s.catalog.library() {
			if strings.Contains(normal(v.Artist+" "+v.Title), normal(q.Get("q"))) {
				items = append(items, v)
			}
			if len(items) >= 250 {
				break
			}
		}
		ok(w, items)
	case "/commons", "/enrich":
		if len(r.URL.RawQuery) > 2400 {
			bad(w, 400, "Слишком длинный запрос")
			return true
		}
		ctx, cancel := context.WithTimeout(r.Context(), 9*time.Second)
		defer cancel()
		key := r.URL.RequestURI()
		if body := cached(key); body != nil {
			w.Header().Set("Content-Type", "application/json")
			w.Write(body)
			return true
		}
		select {
		case jobs <- true:
			defer func() { <-jobs }()
		default:
			bad(w, 429, "Повторите позже")
			return true
		}
		var result any
		if r.URL.Path == "/commons" {
			result = commons(ctx, q)
		} else {
			artist, title := q.Get("artist"), q.Get("title")
			if artist == "" || title == "" {
				bad(w, 400, "Укажите трек и исполнителя")
				return true
			}
			seconds, _ := strconv.ParseFloat(q.Get("duration"), 64)
			if q.Get("type") == "art" {
				result = artwork(ctx, artist, title, q.Get("album"), seconds)
			} else {
				result = lyrics(ctx, artist, title, seconds)
			}
		}
		body, _ := json.Marshal(result)
		if len(body) > 4 && len(body) < 512000 {
			putCache(key, body)
		}
		ok(w, result)
	default:
		return false
	}
	return true
}

var jobs = make(chan bool, 12)

type memo struct {
	until time.Time
	data  []byte
}

var cacheMu sync.Mutex
var responses = map[string]memo{}

func cached(key string) []byte {
	cacheMu.Lock()
	defer cacheMu.Unlock()
	if hit := responses[key]; hit.until.After(time.Now()) {
		return hit.data
	}
	return nil
}
func putCache(key string, body []byte) {
	cacheMu.Lock()
	defer cacheMu.Unlock()
	if len(responses) >= 256 {
		for k := range responses {
			delete(responses, k)
			break
		}
	}
	responses[key] = memo{time.Now().Add(20 * time.Minute), body}
}

var web = &http.Client{Timeout: 7 * time.Second, CheckRedirect: func(r *http.Request, via []*http.Request) error {
	if len(via) > 3 || r.URL.Scheme != "https" || r.URL.Hostname() != via[0].URL.Hostname() {
		return http.ErrUseLastResponse
	}
	return nil
}}

func fetch(ctx context.Context, target string, limit int64) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", target, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "NodeShiftMusic/0.2 (https://nodeshift.pw)")
	res, err := web.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return nil, fmt.Errorf("upstream %d", res.StatusCode)
	}
	return io.ReadAll(io.LimitReader(res.Body, limit))
}
func lookup(ctx context.Context, base string, q url.Values, v any) error {
	data, err := fetch(ctx, base+"?"+q.Encode(), 3<<20)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, v)
}

type lyricsEntry struct {
	ArtistName, TrackName, PlainLyrics, SyncedLyrics string
	Duration                                         float64
}

func exactLyrics(data []lyricsEntry, a, t string, d float64) any {
	var best *lyricsEntry
	for i := range data {
		v := &data[i]
		if !equals(v.ArtistName, a) || !equals(v.TrackName, t) || d <= 0 || math.Abs(d-v.Duration) > 2 {
			continue
		}
		if best == nil || v.SyncedLyrics != "" && best.SyncedLyrics == "" {
			best = v
		}
	}
	if best == nil {
		return nil
	}
	return map[string]string{"text": best.PlainLyrics, "synced": best.SyncedLyrics, "source": "LRCLIB"}
}
func lyrics(ctx context.Context, a, t string, d float64) any {
	var items []lyricsEntry
	if d <= 0 {
		return nil
	}
	lookup(ctx, "https://lrclib.net/api/search", url.Values{"artist_name": {a}, "track_name": {t}}, &items)
	return exactLyrics(items, a, t, d)
}

var serial = regexp.MustCompile("(?s)<script[^>]+id=[\"']serialized-server-data[\"'][^>]*>(.*?)</script>")

func motion(node any) string {
	switch v := node.(type) {
	case map[string]any:
		for _, key := range []string{"motionDetailSquare", "motionSquareVideo1x1"} {
			if field, yes := v[key].(map[string]any); yes {
				if video, yes := field["video"].(string); yes {
					u, err := url.Parse(video)
					if err == nil && u.Scheme == "https" && strings.HasSuffix(u.Hostname(), ".mzstatic.com") && strings.HasSuffix(u.Path, ".m3u8") {
						return video
					}
				}
			}
		}
		for _, child := range v {
			if x := motion(child); x != "" {
				return x
			}
		}
	case []any:
		for _, child := range v {
			if x := motion(child); x != "" {
				return x
			}
		}
	}
	return ""
}
func artwork(ctx context.Context, a, t, album string, d float64) any {
	var data struct {
		Results []struct {
			ArtistName, TrackName, CollectionName, CollectionViewUrl, ArtworkUrl100 string
			TrackTimeMillis                                                         float64
		}
	}
	lookup(ctx, "https://itunes.apple.com/search", url.Values{"term": {a + " " + t}, "entity": {"song"}, "limit": {"20"}}, &data)
	for _, v := range data.Results {
		if !equals(a, v.ArtistName) || !equals(t, v.TrackName) || album != "" && !equals(album, v.CollectionName) || d > 0 && math.Abs(d-v.TrackTimeMillis/1000) > 2 {
			continue
		}
		result := map[string]string{"image": strings.Replace(v.ArtworkUrl100, "100x100bb", "600x600bb", 1)}
		page, err := url.Parse(v.CollectionViewUrl)
		if err == nil && page.Scheme == "https" && page.Host == "music.apple.com" {
			page.RawQuery = ""
			b, _ := fetch(ctx, page.String(), 7<<20)
			if m := serial.FindSubmatch(b); len(m) > 1 {
				var root any
				if json.Unmarshal(m[1], &root) == nil {
					result["motion"] = motion(root)
				}
			}
		}
		return result
	}
	return nil
}
func commons(ctx context.Context, q url.Values) any {
	query := url.Values{"action": {"query"}, "format": {"json"}, "prop": {"imageinfo"}, "iiprop": {"url|mime"}}
	if id := q.Get("id"); id != "" {
		if _, e := strconv.ParseUint(id, 10, 64); e != nil {
			return nil
		}
		query.Set("pageids", id)
	} else {
		query.Set("generator", "search")
		query.Set("gsrsearch", "filetype:audio "+q.Get("q"))
		query.Set("gsrnamespace", "6")
		query.Set("gsrlimit", "16")
	}
	var res struct {
		Query struct {
			Pages map[string]struct {
				Title     string
				ImageInfo []struct{ URL, Mime string }
			}
		}
	}
	if lookup(ctx, "https://commons.wikimedia.org/w/api.php", query, &res) != nil {
		return nil
	}
	out := []map[string]string{}
	for id, page := range res.Query.Pages {
		if len(page.ImageInfo) == 0 {
			continue
		}
		f := page.ImageInfo[0]
		if !strings.HasPrefix(f.URL, "https://upload.wikimedia.org/") || !strings.HasPrefix(f.Mime, "audio/") && f.Mime != "application/ogg" {
			continue
		}
		base := strings.TrimPrefix(strings.TrimSuffix(page.Title, filepath.Ext(page.Title)), "File:")
		artist, title, found := strings.Cut(base, " - ")
		if !found {
			artist = "Wikimedia Commons"
			title = base
		}
		out = append(out, map[string]string{"ID": "wc:" + id, "Title": title, "Artist": artist, "Album": "Wikimedia Commons", "stream": f.URL})
	}
	return out
}
