package main

import (
	"encoding/json"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
)

func TestLibrary(t *testing.T) {
	path := filepath.Join(t.TempDir(), "store.json")
	s, err := load(path)
	if err != nil {
		t.Fatal(err)
	}
	call := func(method, path, key, body string, status int) string {
		r := httptest.NewRequest(method, "/"+path, strings.NewReader(body))
		r.Header.Set("Authorization", "Bearer "+key)
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s %d: %s", path, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	register := func(name string) string {
		var a struct{ Token string }
		json.Unmarshal([]byte(call("POST", "register", "", "{\"Login\":\""+name+"\",\"Password\":\"password1\"}", 200)), &a)
		return a.Token
	}
	a, b := register("alice"), register("bob")
	call("GET", "library", "", "", 401)
	call("PUT", "library", a, `{"Tracks":[{"ID":"dz:1","Title":"song","audio":"data:"}]}`, 400)
	call("PUT", "library", a, `{"Likes":["dz:2"]}`, 400)
	call("PUT", "library", a, `{"Likes":["dz:1"],"Tracks":[{"ID":"dz:1","Title":"song"}]}`, 200)
	call("PUT", "library", a, "{}", 409)
	if strings.Contains(call("GET", "library", b, "", 200), "song") {
		t.Fatal("isolation")
	}
	call("POST", "social", a, `{"Kind":"listen","Value":"30"}`, 200)
	if strings.Contains(call("GET", "social", b, "", 200), "alice") {
		t.Fatal("stats private by default")
	}
	call("PUT", "library", a, `{"Revision":1,"Privacy":{"stats":1}}`, 200)
	call("POST", "social", a, `{"Kind":"friend","Value":"@bob"}`, 200)
	call("POST", "social", b, `{"Kind":"friend","Value":"alice"}`, 200)
	if !strings.Contains(call("GET", "social", b, "", 200), "\"Seconds\":30") {
		t.Fatal("friend stats missing")
	}
	call("POST", "social", a, `{"Kind":"create","Value":"music"}`, 200)
	call("POST", "social", b, `{"Kind":"message","Room":"music","Value":"test"}`, 403)
	call("POST", "logout", a, "{}", 200)
	call("GET", "library", a, "", 401)
	s, err = load(path)
	if err != nil || s.Users["alice"].Library.Revision != 2 || len(s.Users["bob"].Friends) != 1 {
		t.Fatal("reload")
	}
	call("POST", "login", "", `{"Login":"@alice","Password":"password1"}`, 200)
}

func TestUsernameChange(t *testing.T) {
	path := filepath.Join(t.TempDir(), "store.json")
	s, err := load(path)
	if err != nil {
		t.Fatal(err)
	}
	call := func(method, route, key, body string, status int) string {
		r := httptest.NewRequest(method, "/"+route, strings.NewReader(body))
		if key != "" {
			r.Header.Set("Authorization", "Bearer "+key)
		}
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s %s -> %d (want %d): %s", method, route, w.Code, status, w.Body.String())
		}
		return w.Body.String()
	}
	register := func(name string) string {
		var a struct{ Token string }
		json.Unmarshal([]byte(call("POST", "register", "", `{"Login":"`+name+`","Password":"password1"}`, 200)), &a)
		return a.Token
	}
	a, b := register("alice"), register("bob")
	call("POST", "social", a, `{"Kind":"friend","Value":"bob"}`, 200)
	call("POST", "social", b, `{"Kind":"friend","Value":"alice"}`, 200)
	call("POST", "social", a, `{"Kind":"create","Value":"lounge"}`, 200)
	call("POST", "social", a, `{"Kind":"message","Room":"lounge","Value":"hi"}`, 200)

	// Taken username check
	if !strings.Contains(call("GET", "username?name=bob", a, "", 200), `"available":false`) {
		t.Fatal("bob should be taken")
	}
	// Reserved username check
	if !strings.Contains(call("GET", "username?name=admin", a, "", 200), `"reserved"`) {
		t.Fatal("admin should be reserved")
	}
	// Free username check (with leading @)
	if !strings.Contains(call("GET", "username?name=@alice_new", a, "", 200), `"available":true`) {
		t.Fatal("alice_new should be available")
	}
	// Conflict on POST
	call("POST", "username", a, `{"Name":"bob"}`, 409)
	call("POST", "username", a, `{"Name":"admin"}`, 409)
	call("POST", "username", a, `{"Name":"a"}`, 400)
	// Successful rename
	if !strings.Contains(call("POST", "username", a, `{"Name":"@Alice_New"}`, 200), `"alice_new"`) {
		t.Fatal("rename failed")
	}
	// Session still valid under new name, old name freed
	call("GET", "library", a, "", 200)
	if s.Users["alice"] != nil || s.Users["alice_new"] == nil {
		t.Fatal("users map not updated")
	}
	if s.Users["bob"].Friends[0] != "alice_new" {
		t.Fatalf("friend not updated: %v", s.Users["bob"].Friends)
	}
	if s.Rooms[0].Owner != "alice_new" || s.Messages[0].Name != "alice_new" {
		t.Fatal("rooms/messages not updated")
	}
}
