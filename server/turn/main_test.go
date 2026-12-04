package main

import (
	"net"
	"testing"
)

func TestAllowedPeer(t *testing.T) {
	for ip, want := range map[string]bool{
		"81.56.191.220": true, "8.8.8.8": true,
		"192.168.1.140": false, "10.1.2.3": false, "172.16.0.1": false, "127.0.0.1": false,
		"100.64.1.1": false, "169.254.1.1": false, "224.0.0.1": false, "0.0.0.0": false,
	} {
		if got := allowedPeer(net.ParseIP(ip)); got != want {
			t.Errorf("%s: %v, voglio %v", ip, got, want)
		}
	}
}

func TestRelayRange(t *testing.T) {
	if lo, hi, err := relayRange("19500-19599"); err != nil || lo != 19500 || hi != 19599 {
		t.Fatal(lo, hi, err)
	}
	for _, bad := range []string{"", "19500", "80-90", "20000-19000", "a-b"} {
		if _, _, err := relayRange(bad); err == nil {
			t.Errorf("%q accettata", bad)
		}
	}
}
