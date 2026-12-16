package main

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"github.com/coder/websocket"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestRestricted(t *testing.T) {
	for _, host := range []string{"www.deezer.com", "account.deezer.com", "e-cdns-proxy-2.dzcdn.net", "soundcloud.com", "i1.sndcdn.com", "api-v2.soundcloud.com", "playback.media-streaming.soundcloud.cloud"} {
		if !musicHost(host) {
			t.Fatal(host)
		}
	}
	for _, host := range []string{"127.0.0.1", "deezer.com.evil.net", "localhost", "deezer.com:80", "evil-deezer.com", "user@deezer.com", "bad..deezer.com", "foo/deezer.com", "[::1]", "google.com", "api.nodeshift.pw"} {
		if musicHost(host) {
			t.Fatal(host)
		}
	}
	for _, ip := range []string{"127.0.0.1", "::1", "10.0.0.2", "192.168.11.1", "169.254.169.254", "100.65.0.1", "0.0.0.0"} {
		if publicIP(ip) {
			t.Fatal(ip)
		}
	}
	if !publicIP("8.8.8.8") {
		t.Fatal("public")
	}
	w := httptest.NewRecorder()
	relay(w, httptest.NewRequest(http.MethodGet, "/music/player?host=www.deezer.com", nil))
	if w.Code != 403 {
		t.Fatalf("missing authorization returned %d", w.Code)
	}
}

func TestPlayersLive(t *testing.T) {
	if os.Getenv("TEST_LIVE_MUSIC") != "1" {
		t.Skip("live providers")
	}
	srv := httptest.NewServer(http.HandlerFunc(relay))
	defer srv.Close()
	for _, host := range []string{"api.deezer.com", "www.deezer.com", "soundcloud.com"} {
		t.Run(host, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			defer cancel()
			tr := &http.Transport{DisableKeepAlives: true, DialTLSContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
				socket, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http")+"/music/player?host="+host, &websocket.DialOptions{HTTPHeader: http.Header{"X-Nodeshift-Authorized": []string{"1"}}})
				if err != nil {
					return nil, err
				}
				return tls.Client(websocket.NetConn(ctx, socket, websocket.MessageBinary), &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}), nil
			}}
			client := http.Client{Transport: tr, CheckRedirect: func(req *http.Request, via []*http.Request) error { return http.ErrUseLastResponse }}
			path := map[string]string{"api.deezer.com": "/infos", "www.deezer.com": "/de/track/3135556", "soundcloud.com": "/"}[host]
			req, _ := http.NewRequestWithContext(ctx, "GET", "https://"+host+path, nil)
			resp, err := client.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			defer resp.Body.Close()
			if resp.StatusCode != 200 {
				t.Fatal(resp.Status)
			}
			if host == "api.deezer.com" {
				var a struct{ Open bool }
				if json.NewDecoder(resp.Body).Decode(&a) != nil || !a.Open {
					t.Fatal("provider unavailable")
				}
			}
		})
	}
}
