package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

const authority = "https://oauth.nodeshift.pw"
const callback = authority + "/music/discord/callback"
const discordClient = "1577395996827193485"
const ticketLifetime = 10 * time.Minute

var dynGatePath = regexp.MustCompile("^/([a-f0-9]{16}-[a-f0-9]{8})/?$")

type attempt struct {
	preferred, provider, proof, secret, cookie, subject, verifier, otp, viewSlug string
	createdSec                                                                   int64
	expires                                                                      time.Time
	guesses                                                                      int
	started, used, viewed, failed                                                bool
}

type identityService struct {
	sync.Mutex
	tickets  map[string]*attempt
	burned   map[string]time.Time
	exchange func(string, string) (string, string, error)
}

func newIdentity() *identityService {
	return &identityService{
		tickets:  map[string]*attempt{},
		burned:   map[string]time.Time{},
		exchange: discordID,
	}
}

func dynamicSlug(secret string, sec int64) string {
	h := digest(fmt.Sprintf("gate:%s:%d", secret, sec))
	return h[:16] + "-" + h[16:24]
}

var authHTTP = &http.Client{Timeout: 6 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func discordID(code, verifier string) (string, string, error) {
	values := url.Values{"client_id": {discordClient}, "code_verifier": {verifier}, "redirect_uri": {callback}, "code": {code}, "grant_type": {"authorization_code"}}
	reply, err := authHTTP.PostForm("https://discord.com/api/oauth2/token", values)
	if err != nil {
		return "", "", err
	}
	defer reply.Body.Close()
	var access struct {
		Token string `json:"access_token"`
	}
	if reply.StatusCode != 200 || json.NewDecoder(io.LimitReader(reply.Body, 65536)).Decode(&access) != nil || access.Token == "" {
		return "", "", errors.New("discord code")
	}
	r, _ := http.NewRequest("GET", "https://discord.com/api/v10/users/@me", nil)
	r.Header.Set("Authorization", "Bearer "+access.Token)
	profile, err := authHTTP.Do(r)
	if err != nil {
		return "", "", err
	}
	defer profile.Body.Close()
	var user struct{ ID, Username string }
	if profile.StatusCode != 200 || json.NewDecoder(io.LimitReader(profile.Body, 65536)).Decode(&user) != nil || user.ID == "" {
		return "", "", errors.New("discord profile")
	}
	return user.ID, user.Username, nil
}

func ssoID(raw, state string) (string, string, error) {
	claims := jwt.MapClaims{}
	t, err := jwt.ParseWithClaims(raw, claims, func(*jwt.Token) (any, error) {
		key, err := os.ReadFile(os.Getenv("SSO_PUBLIC_KEY"))
		if err != nil {
			return nil, err
		}
		return jwt.ParseRSAPublicKeyFromPEM(key)
	}, jwt.WithAudience("oauth.nodeshift.pw"), jwt.WithExpirationRequired(), jwt.WithIssuer("sso.nodeshift.space"), jwt.WithValidMethods([]string{"RS256"}))
	sub, _ := claims.GetSubject()
	if err != nil || !t.Valid || sub == "" || claims["type"] != "sso" || claims["state"] != state {
		return "", "", errors.New("sso")
	}
	name, _ := claims["preferred_username"].(string)
	return sub, name, nil
}

func providers() map[string]bool {
	return map[string]bool{"discord": true, "sso": os.Getenv("SSO_PUBLIC_KEY") != ""}
}

type flowInput struct{ Provider, Email, ID, Proof, Code string }

func (a *identityService) cleanup(now time.Time) {
	for id, v := range a.tickets {
		if now.After(v.expires) {
			delete(a.tickets, id)
		}
	}
	for slug, exp := range a.burned {
		if now.After(exp) {
			delete(a.burned, slug)
		}
	}
}

func (s *Server) identity(w http.ResponseWriter, r *http.Request) {
	a := s.authn
	if r.Method == "GET" && r.URL.Path == "/music/providers" {
		ok(w, providers())
		return
	}
	if r.Method == "GET" {
		a.browser(w, r)
		return
	}
	var p flowInput
	if !read(w, r, &p) {
		return
	}
	a.Lock()
	now := time.Now()
	a.cleanup(now)

	if r.URL.Path == "/music/start" && r.Method == "POST" {
		if !providers()[p.Provider] {
			a.Unlock()
			bad(w, 503, "Этот способ входа ещё не подключён на сервере")
			return
		}
		if len(a.tickets) >= 2000 {
			a.Unlock()
			bad(w, 429, "Повторите позже")
			return
		}
		id, proof, secret := token(), token(), token()
		sec := now.Unix()
		slug := dynamicSlug(secret, sec)
		exp := now.Add(ticketLifetime)
		ticket := &attempt{
			provider:   p.Provider,
			proof:      digest(proof),
			secret:     secret,
			createdSec: sec,
			expires:    exp,
		}
		a.tickets[id] = ticket
		a.Unlock()
		ok(w, map[string]any{
			"id":      id,
			"proof":   proof,
			"slug":    slug,
			"url":     authority + "/" + slug + "/",
			"expires": exp.UnixMilli(),
		})
		return
	}

	if r.URL.Path == "/music/link" && r.Method == "POST" {
		ticket := a.tickets[p.ID]
		if ticket == nil || ticket.started || !same(ticket.proof, digest(p.Proof)) || now.After(ticket.expires) {
			a.Unlock()
			bad(w, 410, "Ссылка входа истекла или уже открыта")
			return
		}
		slug := dynamicSlug(ticket.secret, now.Unix())
		exp := ticket.expires.UnixMilli()
		a.Unlock()
		ok(w, map[string]any{
			"slug":    slug,
			"url":     authority + "/" + slug + "/",
			"expires": exp,
		})
		return
	}

	defer a.Unlock()
	ticket := a.tickets[p.ID]
	if r.URL.Path != "/music/finish" || r.Method != "POST" || ticket == nil || !same(ticket.proof, digest(p.Proof)) || now.After(ticket.expires) {
		bad(w, 401, "Запрос входа истёк")
		return
	}
	if ticket.failed {
		delete(a.tickets, p.ID)
		bad(w, 401, "Вход отменён или не подтверждён")
		return
	}
	if ticket.subject == "" {
		ok(w, map[string]any{"waiting": true, "expires": ticket.expires.UnixMilli()})
		return
	}
	if p.Code != "" && !same(ticket.otp, digest(p.ID+p.Code)) {
		ticket.guesses++
		if ticket.guesses >= 5 {
			delete(a.tickets, p.ID)
		}
		bad(w, 401, "Код не подошёл")
		return
	}
	delete(a.tickets, p.ID)
	// Provider subjects are separate identities. Never link an unverified local email automatically.
	s.Lock()
	defer s.Unlock()
	subject := digest(ticket.provider + ":" + ticket.subject)
	var u *Account
	for _, existing := range s.Users {
		if existing.Identity == subject {
			u = existing
			break
		}
	}
	if u == nil {
		name := s.publicHandle(ticket.preferred)
		u = &Account{Name: name, Identity: subject, Provider: ticket.provider, StorageID: "account-" + token()}
		s.Users[name] = u
		if !s.commit(w) {
			return
		}
	} else if u.Provider == "" {
		u.Provider = ticket.provider
		if u.Name == ticket.provider+"_"+subject[:16] || u.Name == ticket.provider+"_"+subject[:20] {
			s.renameAccount(u, s.publicHandle(ticket.preferred))
		}
		if !s.commit(w) {
			return
		}
	}
	s.issue(w, u, "")
}

func renderGone(w http.ResponseWriter, msg string) {
	nonce := token()[:24]
	w.Header().Set("Cache-Control", "no-store, no-cache, must-revalidate")
	w.Header().Set("Pragma", "no-cache")
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Content-Security-Policy", fmt.Sprintf("default-src 'none'; style-src 'nonce-%s'; frame-ancestors 'none'; base-uri 'none'", nonce))
	w.WriteHeader(410)
	fmt.Fprintf(w, "<!doctype html><html lang=ru><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>Ссылка недействительна · nodeshift.pw</title><style nonce='%s'>body{background:#060606;color:#f2f2f2;font:15px/1.6 system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;text-align:center}main{max-width:400px;padding:28px;border:1px solid #1f1f22;border-radius:16px;background:#0e0e10}h1{font-size:18px;margin:0 0 10px}p{color:#8e8e98;margin:0}</style><main><h1>Ссылка недействительна</h1><p>%s</p></main></html>", nonce, msg)
}

func renderDynamicDone(w http.ResponseWriter, state, code string, remainingSec int64) {
	nonce := token()[:24]
	w.Header().Set("Cache-Control", "no-store, no-cache, must-revalidate")
	w.Header().Set("Pragma", "no-cache")
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Content-Security-Policy", fmt.Sprintf("default-src 'none'; style-src 'nonce-%s'; script-src 'nonce-%s'; frame-ancestors 'none'; base-uri 'none'", nonce, nonce))
	fmt.Fprintf(w, `<!doctype html><html lang=ru><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Вход подтверждён · nodeshift.pw</title><style nonce="%s">body{background:#060606;color:#f5f5f5;font:15px/1.6 system-ui,sans-serif;display:grid;place-items:center;min-height:92vh;margin:0;text-align:center}main{max-width:410px;width:90%%;padding:28px;border:1px solid #1f1f22;border-radius:18px;background:#0d0d0f}h1{font-size:20px;margin:0 0 8px}p{color:#9696a0;margin:0 0 16px}.ok{display:inline-block;color:#c3ff80;border:1px solid rgba(195,255,128,.3);padding:4px 11px;border-radius:99px;font:600 12px ui-monospace,monospace;margin-bottom:14px}a.btn{display:block;color:#090909;background:#f5f5f5;padding:13px;border-radius:12px;text-decoration:none;font-weight:600;margin-bottom:14px}code{display:block;font:500 12px ui-monospace,monospace;color:#7fb347;margin-bottom:8px}b#otp{letter-spacing:4px;font:700 22px ui-monospace,monospace;color:#d8d8e0}small{display:block;color:#6e6e77;margin-top:12px;font-size:12px}</style><main id="box"><span class="ok">● СЕССИЯ ПОДТВЕРЖДЕНА</span><h1>nodeshift.pw</h1><p>Приложение автоматически принимает вход — вернитесь в окно плеера. Эта страница одноразовая.</p><code id="slug"></code><a class="btn" id="deep" href="nodeshiftpw://login?id=%s&amp;code=%s">Открыть nodeshift.pw</a><small>Резервный код (действует <span id="ttl"></span>):</small><b id="otp">%s</b></main><script nonce="%s">(function(){var left=%d,ttl=document.getElementById("ttl"),sl=document.getElementById("slug"),box=document.getElementById("box");function hex(n){var a=new Uint8Array(n/2);crypto.getRandomValues(a);return Array.from(a,function(b){return b.toString(16).padStart(2,"0")}).join("")}function rot(){var s=hex(16)+"-"+hex(8);sl.textContent="/"+s+"/";try{history.replaceState(null,"","/"+s+"/")}catch(e){}}function tick(){if(left<=0){box.innerHTML="<h1>Время входа истекло</h1><p>Одноразовая сессия закрыта (10 минут). Запустите вход заново из приложения.</p>";return}var m=Math.floor(left/60),s=left%%60;ttl.textContent=m+":"+String(s).padStart(2,"0");left--;rot()}tick();setInterval(tick,1000);setTimeout(function(){try{window.location.href=document.getElementById("deep").href}catch(e){}},180)})()</script></html>`,
		nonce, state, code, code, nonce, remainingSec)
}

func (a *identityService) startRedirect(w http.ResponseWriter, r *http.Request, state string, t *attempt) {
	t.started = true
	cookie := token()
	t.cookie = digest(cookie)
	http.SetCookie(w, &http.Cookie{Name: "__Host-ns-music", Value: cookie, HttpOnly: true, Secure: true, SameSite: http.SameSiteLaxMode, Path: "/", MaxAge: int(ticketLifetime.Seconds())})
	dest := "https://sso.nodeshift.space/api/auth/go?" + url.Values{"redirect": {authority + "/music/sso/callback?state=" + state}, "via": {"token"}}.Encode()
	if t.provider == "discord" {
		t.verifier = token()
		sum := sha256.Sum256([]byte(t.verifier))
		challenge := base64.RawURLEncoding.EncodeToString(sum[:])
		dest = "https://discord.com/oauth2/authorize?" + url.Values{"code_challenge": {challenge}, "code_challenge_method": {"S256"}, "client_id": {discordClient}, "response_type": {"code"}, "scope": {"identify"}, "redirect_uri": {callback}, "state": {state}}.Encode()
	}
	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(w, r, dest, 302)
}

func (a *identityService) browser(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Content-Security-Policy", "default-src 'none'")
	w.Header().Set("Cache-Control", "no-store")
	q := r.URL.Query()
	now := time.Now()
	a.Lock()
	a.cleanup(now)

	// Dynamic single-use /<16hex>-<8hex>/ handler
	if m := dynGatePath.FindStringSubmatch(r.URL.Path); len(m) == 2 {
		slug := m[1]
		if _, wasBurned := a.burned[slug]; wasBurned {
			a.Unlock()
			renderGone(w, "Эта одноразовая ссылка уже была открыта. Повторный переход заблокирован.")
			return
		}
		// 1. Check if it's a post-callback dynamic confirmation page slug
		for state, t := range a.tickets {
			if t.viewSlug == slug {
				if t.viewed || now.After(t.expires) {
					a.burned[slug] = now.Add(ticketLifetime)
					a.Unlock()
					renderGone(w, "Страница подтверждения одноразовая и уже закрыта.")
					return
				}
				t.viewed = true
				a.burned[slug] = t.expires
				rem := int64(t.expires.Sub(now).Seconds())
				if rem < 1 {
					rem = 1
				}
				code := t.verifier // stores display OTP after callback
				a.Unlock()
				renderDynamicDone(w, state, code, rem)
				return
			}
		}
		// 2. Check if it's a per-second rotating launch slug for an active 10-minute ticket
		nowSec := now.Unix()
		for state, t := range a.tickets {
			if now.After(t.expires) {
				continue
			}
			minSec := t.createdSec - 2
			maxSec := nowSec + 2
			if maxSec-minSec > 610 {
				minSec = maxSec - 610
			}
			matched := false
			for sec := maxSec; sec >= minSec; sec-- {
				if dynamicSlug(t.secret, sec) == slug {
					matched = true
					break
				}
			}
			if matched {
				a.burned[slug] = t.expires
				if t.started {
					a.Unlock()
					renderGone(w, "Сеанс входа уже запущен. Повторно открыть ссылку нельзя.")
					return
				}
				defer a.Unlock()
				a.startRedirect(w, r, state, t)
				return
			}
		}
		a.Unlock()
		renderGone(w, "Ссылка устарела (действует 10 минут) или не существует.")
		return
	}

	if r.URL.Path == "/music/open" {
		defer a.Unlock()
		t := a.tickets[q.Get("id")]
		if t == nil || t.started || now.After(t.expires) {
			renderGone(w, "Ссылка устарела или уже была использована.")
			return
		}
		a.startRedirect(w, r, q.Get("id"), t)
		return
	}

	state := q.Get("state")
	t := a.tickets[state]
	cookie, err := r.Cookie("__Host-ns-music")
	if t == nil || !t.started || t.used || err != nil || !same(t.cookie, digest(cookie.Value)) || r.URL.Path != "/music/"+t.provider+"/callback" || now.After(t.expires) {
		a.Unlock()
		renderGone(w, "Запрос входа недействителен или время (10 минут) истекло.")
		return
	}
	if t.provider == "discord" && q.Get("iss") != "https://discord.com" {
		a.Unlock()
		bad(w, 400, "Не удалось проверить источник ответа Discord")
		return
	}
	t.used = true
	verifier := t.verifier
	a.Unlock()

	var sub, preferred string
	if t.provider == "discord" && q.Get("code") != "" {
		sub, preferred, err = a.exchange(q.Get("code"), verifier)
	} else if t.provider == "sso" {
		sub, preferred, err = ssoID(q.Get("sso_token"), state)
	}
	a.Lock()
	defer a.Unlock()
	if err != nil || sub == "" {
		t.failed = true
		bad(w, 401, "Вход не подтверждён")
		return
	}
	n, err := rand.Int(rand.Reader, big.NewInt(100000000))
	if err != nil {
		bad(w, 500, "Повторите вход")
		return
	}
	code := fmt.Sprintf("%08d", n)
	t.otp = digest(state + code)
	t.subject = sub
	t.preferred = preferred
	t.verifier = code
	t.viewSlug = dynamicSlug(token(), time.Now().UnixNano())
	if !strings.HasPrefix(r.URL.Path, "/music/") {
		renderDynamicDone(w, state, code, int64(t.expires.Sub(time.Now()).Seconds()))
		return
	}
	http.Redirect(w, r, authority+"/"+t.viewSlug+"/", 302)
}

var internalHandle = regexp.MustCompile("^(sso|discord)_[0-9a-f]{16}([0-9a-f]{4})?$")

// A provider nickname is a suggestion, never a key for account linking.
func (s *Server) publicHandle(preferred string) string {
	name := strings.ToLower(strings.TrimPrefix(strings.TrimSpace(preferred), "@"))
	if !validHandle.MatchString(name) || reservedHandles[name] || internalHandle.MatchString(name) {
		name = "listener"
	} else if s.Users[name] == nil {
		return name
	}
	if len(name) > 22 {
		name = name[:22]
	}
	for {
		candidate := name + "_" + token()[:6]
		if s.Users[candidate] == nil {
			return candidate
		}
	}
}
