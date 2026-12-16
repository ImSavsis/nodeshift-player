// The Frankfurt edge forwards TLS for the two official music players.
// nginx authenticates the NodeShift session. Provider credentials stay inside TLS.
package main

import (
	"context"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"regexp"
	"time"

	"github.com/coder/websocket"
)

const (
	maxConnections = 180
	sessionLimit   = 2 * time.Hour
	dialTimeout    = 8 * time.Second
)

var active = make(chan struct{}, maxConnections)
var allowed = regexp.MustCompile(`^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*(deezer\.com|dzcdn\.net|soundcloud\.com|sndcdn\.com|media-streaming\.soundcloud\.cloud)$`)
var cgnat = netip.MustParsePrefix("100.64.0.0/10")

func musicHost(host string) bool { return len(host) <= 253 && allowed.MatchString(host) }
func publicIP(ip string) bool {
	a, err := netip.ParseAddr(ip)
	return err == nil && a.Is4() && a.IsGlobalUnicast() && !a.IsPrivate() && !cgnat.Contains(a)
}
func dialMusic(ctx context.Context, host string) (net.Conn, error) {
	ips, err := net.DefaultResolver.LookupIP(ctx, "ip4", host)
	if err != nil {
		return nil, err
	}
	for _, addr := range ips {
		if !publicIP(addr.String()) {
			continue
		}
		conn, err := (&net.Dialer{Timeout: dialTimeout}).DialContext(ctx, "tcp4", net.JoinHostPort(addr.String(), "443"))
		if err == nil {
			return conn, nil
		}
	}
	return nil, net.ErrClosed
}
func relay(w http.ResponseWriter, r *http.Request) {
	host := r.URL.Query().Get("host")
	if r.Method != "GET" || r.Header.Get("X-NodeShift-Authorized") != "1" || !musicHost(host) || r.Header.Get("Origin") != "" {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	select {
	case active <- struct{}{}:
		defer func() { <-active }()
	default:
		w.WriteHeader(429)
		return
	}
	dial, cancel := context.WithTimeout(r.Context(), dialTimeout)
	remote, err := dialMusic(dial, host)
	cancel()
	if err != nil {
		w.WriteHeader(502)
		return
	}
	defer remote.Close()
	ws, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer ws.CloseNow()
	ctx, done := context.WithTimeout(r.Context(), sessionLimit)
	defer done()
	client := websocket.NetConn(ctx, ws, websocket.MessageBinary)
	ws.SetReadLimit(65536)
	defer client.Close()
	finished := make(chan struct{}, 2)
	pipe := func(to, from net.Conn) { _, _ = io.Copy(to, from); finished <- struct{}{} }
	go pipe(remote, client)
	go pipe(client, remote)
	select {
	case <-finished:
	case <-ctx.Done():
	}
	remote.Close()
	ws.CloseNow()
}
func main() {
	mux := http.NewServeMux()
	mux.HandleFunc("/music/player", relay)
	server := http.Server{Addr: "127.0.0.1:47689", Handler: mux, ReadHeaderTimeout: 5 * time.Second, MaxHeaderBytes: 8192}
	log.Fatal(server.ListenAndServe())
}
