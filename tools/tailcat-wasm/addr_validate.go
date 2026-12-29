package main

import (
	"errors"
	"regexp"
	"strings"

	"github.com/tailscale/tailcat"
)

var dnsLabel = regexp.MustCompile("^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$")

func officialHost(name string) bool {
	if name == "" || name != strings.TrimSpace(name) {
		return false
	}
	host := strings.ToLower(name)
	if len(host) > 253 || !strings.HasSuffix(host, ".ipn.dev") {
		return false
	}
	for _, label := range strings.Split(host, ".") {
		if !dnsLabel.MatchString(label) {
			return false
		}
	}
	return true
}

func ValidateTailcatAddr(raw string) (tailcat.ConnInfo, error) {
	var empty tailcat.ConnInfo
	if len(raw) < 16 || len(raw) > 512 || !strings.HasPrefix(raw, "tc") {
		return empty, errors.New("invalid Tailcat address format")
	}
	ci, err := tailcat.ParseAddr(tailcat.Addr(raw))
	if err != nil {
		return empty, errors.New("malformed Tailcat address")
	}
	if ci.ServerPublic.IsZero() || ci.ServerDiscoPublic.IsZero() || ci.PresharedKey.IsZero() {
		return empty, errors.New("missing Tailcat identity or pre-shared key")
	}
	if len(ci.Region) == 0 {
		if ci.RegionID <= 0 || ci.RegionID > 10000 {
			return empty, errors.New("invalid relay region ID")
		}
		return ci, nil
	}
	if len(ci.Region) > 2 {
		return empty, errors.New("too many relay regions")
	}
	for _, r := range ci.Region {
		if r == nil || len(r.Nodes) < 1 || len(r.Nodes) > 4 {
			return empty, errors.New("invalid relay node count")
		}
		for _, n := range r.Nodes {
			if n == nil || n.InsecureForTests || n.IPv4 != "" || n.IPv6 != "" || (n.DERPPort != 0 && n.DERPPort != 443) {
				return empty, errors.New("unsafe relay TLS, IP override or port")
			}
			if !officialHost(n.HostName) || (n.CertName != "" && !strings.EqualFold(n.CertName, n.HostName)) {
				return empty, errors.New("untrusted relay hostname or certificate")
			}
		}
	}
	return ci, nil
}
