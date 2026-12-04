// Ponte TURN di Cullary: quando due persone non riescono a collegarsi direttamente (reti con IP condiviso,
// dati mobili...), voce, webcam e schermo passano da qui. Gira sul telefono server accanto a node-server.js.
//
// Entra solo chi ha un permesso temporaneo dato da node-server.js a chi ha fatto l'accesso a Cullary
// (username "scadenza:nome", password = HMAC-SHA1 con TURN_SECRET, come la "TURN REST API").
// Non inoltra verso indirizzi di casa (192.168.x, 127.x...): nessuno può usarlo per entrare nella rete locale.
//
// Variabili: TURN_SECRET (obbligatoria, la stessa di node-server.js), TURN_HOST (nome pubblico, es.
// cullary-xandred.duckdns.org), TURN_PORT (default 19478, UDP e TCP), TURN_RELAY (default 19500-19599, UDP).
// Le porte vanno inoltrate dal router con gli stessi numeri. Se l'IP pubblico cambia, il programma si chiude
// e il servizio (runit) lo fa ripartire con quello nuovo.
//
// Costruzione sul telefono (Termux, Go): cd server/turn && go build -ldflags=-checklinkname=0 -o cullary-turn .
// (-checklinkname=0: una dipendenza di pion, wlynxg/anet, non si collega su Android con Go 1.27 senza.
// Non usare GOOS=linux: parte, ma Android gli nega l'elenco delle interfacce di rete.)
package main

import (
	"context"
	"fmt"
	"log"
	"net"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/pion/logging"
	"github.com/pion/turn/v4"
)

const realm = "cullary"

func env(k, def string) string {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		return v
	}
	return def
}

// publicIP: l'IP pubblico di casa, chiesto al DNS (DuckDNS lo aggiorna ogni 5 minuti)
func publicIP(host string) (net.IP, error) {
	r := &net.Resolver{PreferGo: true, Dial: func(ctx context.Context, network, _ string) (net.Conn, error) {
		return (&net.Dialer{Timeout: 5 * time.Second}).DialContext(ctx, network, "1.1.1.1:53")
	}}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	ips, err := r.LookupIP(ctx, "ip4", host)
	if err != nil || len(ips) == 0 {
		return nil, fmt.Errorf("non trovo l'IP di %s: %v", host, err)
	}
	return ips[0], nil
}

// allowedPeer: solo indirizzi pubblici (niente rete di casa, loopback, CGNAT, link-local, multicast)
func allowedPeer(ip net.IP) bool {
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsMulticast() || ip.IsUnspecified() {
		return false
	}
	if ip4 := ip.To4(); ip4 != nil && ip4[0] == 100 && ip4[1]&0xc0 == 64 { // 100.64.0.0/10
		return false
	}
	return true
}

func relayRange(s string) (uint16, uint16, error) {
	a, b, ok := strings.Cut(s, "-")
	lo, err1 := strconv.Atoi(a)
	hi, err2 := strconv.Atoi(b)
	if !ok || err1 != nil || err2 != nil || lo < 1024 || hi > 65535 || lo > hi {
		return 0, 0, fmt.Errorf("TURN_RELAY non valida: %q (es. 19500-19599)", s)
	}
	return uint16(lo), uint16(hi), nil
}

func main() {
	secret := env("TURN_SECRET", "")
	host := env("TURN_HOST", "cullary-xandred.duckdns.org")
	port := env("TURN_PORT", "19478")
	if len(secret) < 16 {
		log.Fatal("TURN_SECRET mancante o troppo corta")
	}
	lo, hi, err := relayRange(env("TURN_RELAY", "19500-19599"))
	if err != nil {
		log.Fatal(err)
	}
	ip, err := publicIP(host)
	if err != nil {
		log.Fatal(err)
	}

	udp, err := net.ListenPacket("udp4", "0.0.0.0:"+port)
	if err != nil {
		log.Fatal(err)
	}
	tcp, err := net.Listen("tcp4", "0.0.0.0:"+port)
	if err != nil {
		log.Fatal(err)
	}
	gen := func() turn.RelayAddressGenerator {
		return &turn.RelayAddressGeneratorPortRange{RelayAddress: ip, Address: "0.0.0.0", MinPort: lo, MaxPort: hi}
	}
	perm := func(_ net.Addr, peer net.IP) bool { return allowedPeer(peer) }
	logs := logging.NewDefaultLoggerFactory()
	s, err := turn.NewServer(turn.ServerConfig{
		Realm:             realm,
		AuthHandler:       turn.LongTermTURNRESTAuthHandler(secret, logs.NewLogger("auth")),
		PacketConnConfigs: []turn.PacketConnConfig{{PacketConn: udp, RelayAddressGenerator: gen(), PermissionHandler: perm}},
		ListenerConfigs:   []turn.ListenerConfig{{Listener: tcp, RelayAddressGenerator: gen(), PermissionHandler: perm}},
		LoggerFactory:     logs,
	})
	if err != nil {
		log.Fatal(err)
	}
	log.Printf("Ponte TURN su :%s (UDP e TCP), relay %s:%d-%d", port, ip, lo, hi)

	// IP pubblico cambiato (Iliad ogni tanto lo cambia): ci si chiude e runit riparte con quello nuovo
	go func() {
		for range time.Tick(5 * time.Minute) {
			if now, err := publicIP(host); err == nil && !now.Equal(ip) {
				log.Printf("IP pubblico cambiato (%s -> %s): riparto", ip, now)
				s.Close()
				os.Exit(1)
			}
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop
	s.Close()
}
