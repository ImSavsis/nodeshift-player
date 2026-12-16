package main

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"testing"
	"time"
)

func TestSharedMusic(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("requires ffmpeg")
	}
	dir := t.TempDir()
	t.Setenv("NODESHIFT_SHARED_OWNER", "account-id")
	s, err := load(filepath.Join(dir, "store.json"))
	if err != nil {
		t.Fatal(err)
	}
	s.Users["owner"] = &Account{Identity: "account-id", Name: "owner", Friends: []string{"friend"}}
	s.Users["friend"] = &Account{Name: "friend", Friends: []string{"owner"}}
	s.Users["outside"] = &Account{Name: "outside"}
	for _, name := range []string{"owner", "friend", "outside"} {
		s.sessions[digest(name)] = Session{name, time.Now().Add(time.Hour)}
	}
	call := func(method, path, user string, body []byte, span string, status int) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, path, bytes.NewReader(body))
		if user != "" {
			r.Header.Set("Authorization", "Bearer "+user)
		}
		if span != "" {
			r.Header.Set("Range", span)
		}
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s %s: got %d expected %d", method, r.URL.Path, w.Code, status)
		}
		return w
	}
	call("GET", "/catalog?shared=access", "", nil, "", 401)
	call("GET", "/catalog?shared=access", "outside", nil, "", 403)
	call("GET", "/catalog?shared=access", "friend", nil, "", 204)
	s.Users["owner"].Friends = []string{"friend", "a", "b", "c", "d"}
	s.Users["outside"].Requests = []string{"owner"}
	call("POST", "/social", "outside", []byte(`{"Kind":"friend","Value":"@owner"}`), "", 409)
	s.Users["owner"].Friends = []string{"friend"}
	s.Users["outside"].Requests = nil
	const list = "/catalog?shared=list"
	const upload = "/catalog?shared=upload&artist=Artist&title=Song"
	call("GET", list, "", nil, "", 401)
	call("GET", list, "outside", nil, "", 403)
	call("POST", upload, "friend", nil, "", 403)
	call("POST", upload, "owner", []byte("not audio"), "", 422)
	data, err := exec.Command("ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=220:duration=66", "-f", "flac", "pipe:1").Output()
	if err != nil {
		t.Fatal(err)
	}
	call("POST", upload, "owner", data, "", 200)
	call("POST", upload, "owner", data, "", 200)
	var res struct {
		Tracks []struct {
			ID         string
			Duration   float64
			Format     string
			SampleRate int
			Bits       int
		}
		Owner bool
	}
	w := call("GET", list, "friend", nil, "", 200)
	if json.Unmarshal(w.Body.Bytes(), &res) != nil || len(res.Tracks) != 1 || res.Owner || res.Tracks[0].Duration < 65 {
		t.Fatal("missing full recording")
	}
	if tr := res.Tracks[0]; tr.Format != "FLAC" || tr.Bits != 16 || tr.SampleRate != 44100 {
		t.Fatal("wrong FLAC format", tr)
	}
	id := res.Tracks[0].ID
	if bytes.Contains(call("GET", "/catalog", "", nil, "", 200).Body.Bytes(), []byte("Song")) {
		t.Fatal("private title leaked")
	}
	play := "/catalog?shared=play&id=" + id
	call("GET", play, "outside", nil, "", 403)
	var ticket string
	if json.Unmarshal(call("GET", play, "friend", nil, "", 200).Body.Bytes(), &ticket) != nil || ticket == "" {
		t.Fatal("missing ticket")
	}
	path := "/media/tracks/" + id + "/audio"
	call("GET", path, "", nil, "", 404)
	call("GET", path+"?ticket="+ticket+"x", "", nil, "", 404)
	path += "?ticket=" + ticket
	head := call("HEAD", path, "", nil, "", 200)
	if head.Header().Get("Content-Type") != "audio/flac" || head.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatal("wrong media type/cache")
	}
	full := call("GET", path, "", nil, "", 200).Body.Bytes()
	if strconv.Itoa(len(full)) != head.Header().Get("Content-Length") || !bytes.Equal(full, data) {
		t.Fatal("expected original FLAC, byte for byte")
	}
	offset := len(data) * 3 / 4
	part := call("GET", path, "", nil, "bytes="+strconv.Itoa(offset)+"-"+strconv.Itoa(offset+1023), 206)
	if !bytes.Equal(part.Body.Bytes(), full[offset:offset+1024]) {
		t.Fatal("seek beyond 30s failed")
	}
	if err := os.WriteFile(filepath.Join(dir, "verify.flac"), full, 0600); err != nil {
		t.Fatal(err)
	}
	if err := exec.Command("ffmpeg", "-v", "error", "-xerror", "-i", filepath.Join(dir, "verify.flac"), "-f", "null", "-").Run(); err != nil {
		t.Fatal(err)
	}
	call("DELETE", "/catalog?shared=remove&id="+id, "friend", nil, "", 403)
	call("POST", "/social", "owner", []byte(`{"Kind":"unfriend","Value":"@friend"}`), "", 200)
	call("GET", path, "", nil, "", 404)
	call("GET", list, "friend", nil, "", 403)
	call("DELETE", "/catalog?shared=remove&id="+id, "owner", nil, "", 200)
	call("GET", path, "", nil, "", 404)
}
