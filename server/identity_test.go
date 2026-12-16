package main

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func TestIdentity(t *testing.T) {
	s, _ := load(filepath.Join(t.TempDir(), "store.json"))
	req := func(method, path string, data any, cookie *http.Cookie, status int) *httptest.ResponseRecorder {
		b, _ := json.Marshal(data)
		r := httptest.NewRequest(method, "https://oauth.nodeshift.pw"+path, strings.NewReader(string(b)))
		if cookie != nil {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s %d (want %d): %s", path, w.Code, status, w.Body.String())
		}
		return w
	}
	t.Setenv("DISCORD_CLIENT_SECRET", "")
	key, _ := rsa.GenerateKey(rand.Reader, 2048)
	pub, _ := x509.MarshalPKIXPublicKey(&key.PublicKey)
	path := filepath.Join(t.TempDir(), "pub.pem")
	os.WriteFile(path, pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: pub}), 0600)
	t.Setenv("SSO_PUBLIC_KEY", path)
	var challenge string
	s.authn.exchange = func(code, verifier string) (string, string, error) {
		hash := sha256.Sum256([]byte(verifier))
		if code != "ok" || len(verifier) < 43 || challenge != base64.RawURLEncoding.EncodeToString(hash[:]) {
			t.Fatal("PKCE verification")
		}
		return "12345", "musicfan", nil
	}

	slugPattern := regexp.MustCompile(`^https://oauth\.nodeshift\.pw/([a-f0-9]{16}-[a-f0-9]{8})/$`)

	legacy := "sso_" + digest("sso:1")[:16]
	old := &Account{Name: legacy, Identity: digest("sso:1"), Library: Library{Artists: []string{"Test"}}}
	s.Users[legacy] = old
	prefix := old.mediaPrefix()
	for i, provider := range []string{"sso", "discord", "sso"} {
		var startRes struct {
			ID, Proof, Slug, URL string
		}
		w := req("POST", "/music/start", flowInput{Provider: provider}, nil, 200)
		json.Unmarshal(w.Body.Bytes(), &startRes)
		m := slugPattern.FindStringSubmatch(startRes.URL)
		if len(m) != 2 {
			t.Fatalf("expected /16hex-8hex/ url, got %s", startRes.URL)
		}
		gatePath := "/" + m[1] + "/"

		// /music/link works before opening
		req("POST", "/music/link", flowInput{ID: startRes.ID, Proof: startRes.Proof}, nil, 200)

		// First open of /16hex-8hex/ -> 302 redirect
		w = req("GET", gatePath, nil, nil, 302)
		cookie := w.Result().Cookies()[0]

		// Second open of same /16hex-8hex/ -> 410 single-use blocked!
		req("GET", gatePath, nil, nil, 410)
		// /music/link after started -> 410
		req("POST", "/music/link", flowInput{ID: startRes.ID, Proof: startRes.Proof}, nil, 410)

		if provider == "discord" {
			u, e := url.Parse(w.Header().Get("Location"))
			if e != nil || u.Host != "discord.com" {
				t.Fatal("Discord authorization URL")
			}
			q := u.Query()
			challenge = q.Get("code_challenge")
			if len(challenge) != 43 || q.Get("code_challenge_method") != "S256" || q.Get("state") != startRes.ID || q.Get("scope") != "identify" || q.Get("redirect_uri") != callback || q.Has("client_secret") || q.Has("code_verifier") {
				t.Fatal("bad Discord query")
			}
		}

		cbPath := "/music/" + provider + "/callback?state=" + startRes.ID + "&code=ok"
		if provider == "discord" {
			req("GET", cbPath+"&iss=https%3A%2F%2Fexample.org", nil, cookie, 400)
			cbPath += "&iss=https%3A%2F%2Fdiscord.com"
		}
		if provider == "sso" {
			signed, _ := jwt.NewWithClaims(jwt.SigningMethodRS256, jwt.MapClaims{"sub": "1", "preferred_username": "@MusicFan", "iss": "sso.nodeshift.space", "state": startRes.ID, "type": "sso", "aud": "oauth.nodeshift.pw", "exp": time.Now().Add(time.Minute).Unix()}).SignedString(key)
			cbPath += "&sso_token=" + signed
		}

		// Callback without cookie -> 410
		req("GET", cbPath, nil, nil, 410)
		// Callback with cookie -> 302 to one-time dynamic page /16hex-8hex/
		cbRes := req("GET", cbPath, nil, cookie, 302)
		viewLoc := cbRes.Header().Get("Location")
		vm := slugPattern.FindStringSubmatch(viewLoc)
		if len(vm) != 2 {
			t.Fatalf("expected dynamic /16hex-8hex/ redirect, got %s", viewLoc)
		}
		viewPath := "/" + vm[1] + "/"
		// First open of dynamic confirmation page -> 200
		page := req("GET", viewPath, nil, nil, 200)
		// Second open / refresh of dynamic confirmation page -> 410 single-use!
		req("GET", viewPath, nil, nil, 410)
		// Replay of callback -> 410
		req("GET", cbPath, nil, cookie, 410)

		p := flowInput{ID: startRes.ID, Proof: startRes.Proof}
		if i == 0 {
			// Test automatic app acceptance WITHOUT typing any code!
			w = req("POST", "/music/finish", p, nil, 200)
		} else {
			// Test manual code validation still rejects bad code and accepts real code
			p.Code = "00000000"
			if strings.Contains(page.Body.String(), ">00000000<") {
				p.Code = "11111111"
			}
			req("POST", "/music/finish", p, nil, 401)
			p.Code = regexp.MustCompile(`id="otp">([0-9]{8})</b>`).FindStringSubmatch(page.Body.String())[1]
			w = req("POST", "/music/finish", p, nil, 200)
		}
		if !strings.Contains(w.Body.String(), "\"token\"") {
			t.Fatal("missing session")
		}
		var result struct{ Name, Provider, StorageID string }
		json.Unmarshal(w.Body.Bytes(), &result)
		if result.Provider != provider || strings.HasPrefix(result.Name, provider+"_") || result.StorageID == "" {
			t.Fatal("missing public handle or stable storage")
		}
		if provider == "sso" && (result.Name != "musicfan" || old.mediaPrefix() != prefix || s.Users["musicfan"] != old || len(old.Library.Artists) != 1) {
			t.Fatal("SSO migration lost identity")
		}
		// Replay finish -> 401
		req("POST", "/music/finish", p, nil, 401)
	}
	if len(s.Users) != 2 {
		t.Fatal("identities mixed")
	}
}

func TestPublicHandle(t *testing.T) {
	s := &Server{Store: Store{Users: map[string]*Account{"alex": {Name: "alex"}}}}
	for _, v := range []string{"Alex", "@admin", "user@example.com", "sso_0123456789abcdef", ""} {
		name := s.publicHandle(v)
		if !validHandle.MatchString(name) || reservedHandles[name] || internalHandle.MatchString(name) || s.Users[name] != nil {
			t.Fatal(name)
		}
	}
}
