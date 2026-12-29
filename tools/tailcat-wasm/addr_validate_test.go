package main

import (
	"bytes"
	"encoding/base64"
	"strings"
	"testing"

	"github.com/tailscale/tailcat"
	"tailscale.com/tailcfg"
)

func TestValidateTailcatAddr(t *testing.T) {
	check := func(raw string, valid bool) {
		t.Helper()
		if _, err := ValidateTailcatAddr(raw); (err == nil) != valid {
			t.Fatalf("wanted valid=%v, got %v", valid, err)
		}
	}
	pk := tailcat.NewPrivateKey()
	ci := pk.Public
	ci.RegionID = 304
	check(string(ci.Addr()), true)
	// Exercise an explicitly encoded zero key as well as an omitted one.
	raw, err := base64.RawURLEncoding.DecodeString(string(ci.Addr())[2:])
	if err != nil {
		t.Fatal(err)
	}
	raw = bytes.Replace(raw, ci.PresharedKey[:], make([]byte, len(ci.PresharedKey)), 1)
	check("tc"+base64.RawURLEncoding.EncodeToString(raw), false)
	ci.PresharedKey = tailcat.PresharedKey{}
	check(string(ci.Addr()), false)
	check("tc"+strings.Repeat("a", 511), false)
	ci = pk.Public
	ci.RegionID = 304
	ci.ServerDiscoPublic = tailcat.DiscoPublic{}
	check(string(ci.Addr()), false)
	ci = pk.Public
	ci.RegionID = 304
	ci.ServerPublic = tailcat.NodePublic{}
	check(string(ci.Addr()), false)
	ci = pk.Public
	ci.RegionID = 10001
	check(string(ci.Addr()), false)
	ci.RegionID = 0
	host := "tc304a.ipn.dev"
	embedded := func(n tailcfg.DERPNode, valid bool) {
		t.Helper()
		ci.Region = []*tailcfg.DERPRegion{{Nodes: []*tailcfg.DERPNode{&n}}}
		check(string(ci.Addr()), valid)
	}
	embedded(tailcfg.DERPNode{HostName: host, DERPPort: 443}, true)
	embedded(tailcfg.DERPNode{HostName: "TC304A.IPN.DEV", DERPPort: 443}, true)
	embedded(tailcfg.DERPNode{HostName: " tc304a.ipn.dev ", DERPPort: 443}, false)
	ci.Region[0].Nodes = append(ci.Region[0].Nodes, &tailcfg.DERPNode{HostName: "localhost"})
	check(string(ci.Addr()), false)
	ci.Region[0].Nodes = nil
	check(string(ci.Addr()), false)
	for _, h := range []string{"localhost", "127.0.0.1", "192.168.1.10", "relay.evil.example", "-foo.ipn.dev", "a..ipn.dev", "a/b.ipn.dev", "foo.ipn.dev.evil"} {
		embedded(tailcfg.DERPNode{HostName: h}, false)
	}
	for _, node := range []tailcfg.DERPNode{
		{HostName: host, DERPPort: 80}, {HostName: host, IPv4: "127.0.0.1"}, {HostName: host, IPv6: "::1"},
		{HostName: host, InsecureForTests: true}, {HostName: host, CertName: "other.ipn.dev"},
	} {
		embedded(node, false)
	}
}
