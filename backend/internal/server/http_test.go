package server

import (
	"net/http/httptest"
	"net/netip"
	"testing"
)

func TestClientIPUsesOnlyTrustedProxyHops(t *testing.T) {
	proxies := []netip.Prefix{netip.MustParsePrefix("10.0.0.2/32"), netip.MustParsePrefix("2001:db8:1::/64")}
	for _, tt := range []struct {
		name, peer, forward, want string
	}{
		{"direct requester", "198.51.100.2:1234", "203.0.113.8", "198.51.100.2"},
		{"single proxy ignores supplied prefix", "10.0.0.2:1234", "203.0.113.8, 198.51.100.2", "198.51.100.2"},
		{"multiple proxies", "10.0.0.2:1234", "198.51.100.2, 2001:db8:1::8", "198.51.100.2"},
		{"invalid forwarding", "10.0.0.2:1234", "203.0.113.8, invalid", "10.0.0.2"},
		{"mapped network address", "[::ffff:198.51.100.2]:1234", "", "198.51.100.2"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			request := httptest.NewRequest("POST", "/api/v1/auth/login", nil)
			request.RemoteAddr = tt.peer
			request.Header.Set("X-Forwarded-For", tt.forward)
			if got := clientIP(request, proxies); got != tt.want {
				t.Fatalf("clientIP = %q, want %q", got, tt.want)
			}
		})
	}
}
