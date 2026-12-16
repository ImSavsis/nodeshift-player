package main

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestRecordingAndRanges(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("NODESHIFT_CATALOG", dir)
	for _, ext := range []string{"mp3", "jpg", "lrc", "webm"} {
		if err := os.WriteFile(filepath.Join(dir, "Артист - Музыка."+ext), []byte("0123456789"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	s, err := load(filepath.Join(dir, "store.json"))
	if err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, httptest.NewRequest("GET", "/catalog", nil))
	var hits []Recording
	if err = json.Unmarshal(w.Body.Bytes(), &hits); err != nil || len(hits) != 1 {
		t.Fatalf("catalog: %s", w.Body)
	}
	v := hits[0]
	if !v.Motion || !v.Cover || !v.Lyrics || v.Artist != "Артист" || v.Title != "Музыка" {
		t.Fatalf("record: %+v", v)
	}
	for _, kind := range []string{"audio", "cover", "motion", "lyrics", "invalid"} {
		r := httptest.NewRequest("GET", "/media/tracks/"+v.ID+"/"+kind, nil)
		r.Header.Set("Range", "bytes=4-6")
		w = httptest.NewRecorder()
		s.ServeHTTP(w, r)
		if kind == "invalid" {
			if w.Code != 404 {
				t.Fatal("unexpected file")
			}
		} else if w.Code != 206 || w.Body.String() != "456" {
			t.Errorf("%s: %d %q", kind, w.Code, w.Body.String())
		}
	}
}
func TestLyricsExact(t *testing.T) {
	records := []lyricsEntry{{ArtistName: " Артист ", TrackName: "День", Duration: 180, PlainLyrics: "plain"}, {ArtistName: "Артист", TrackName: "День", Duration: 181, SyncedLyrics: "timed"}}
	result := exactLyrics(records, "артист", "ДЕНЬ", 180)
	if result == nil || result.(map[string]string)["synced"] != "timed" {
		t.Fatal("synchronized version missing")
	}
	if exactLyrics(records, "артист", "День!", 180) != nil || exactLyrics(records, "артист", "День", 198) != nil || exactLyrics(records, "другой", "День", 180) != nil {
		t.Fatal("wrong version")
	}
}
