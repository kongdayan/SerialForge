package main

import (
	"fmt"
	"slices"
	"strings"

	_ "github.com/tailscale/tailcat"
	"tailscale.com/feature/featuretags"
)

func main() {
	keepSet := map[featuretags.FeatureTag]bool{}
	for dep := range featuretags.Requires("netstack") {
		keepSet[dep] = true
	}
	var omit []string
	for ft := range featuretags.Features {
		if ft == "" || !ft.IsOmittable() {
			continue
		}
		if !keepSet[ft] {
			omit = append(omit, ft.OmitTag())
		}
	}
	slices.Sort(omit)
	fmt.Print(strings.Join(omit, ","))
}
