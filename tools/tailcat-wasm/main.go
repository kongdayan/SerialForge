//go:build js && wasm

package main

import (
	"context"
	"errors"
	"io"
	"net"
	"syscall/js"
	"time"

	"github.com/tailscale/tailcat"
	"tailscale.com/types/key"
	"tailscale.com/types/logger"
)

// js/wasm runs on a single thread. Mutate the registries synchronously,
// before any network operation, JS callback or goroutine can yield.
var servers = map[int]*server{}
var conns = map[int]*stream{}
var nextID int

func handle() int { nextID++; return nextID }

type server struct {
	id, limit, active int
	srv               *tailcat.Server
	ln                net.Listener
	revokedPeers      map[key.NodePublic]bool
	peers             map[key.NodePublic]*admission
}
type admission struct {
	streams int
	timeout *time.Timer
}
type stream struct {
	net.Conn
	id      int
	owner   *server
	peer    key.NodePublic
	buf     []byte
	onClose func()
}

func register(c net.Conn, s *server, peer key.NodePublic, onClose func()) int {
	id := handle()
	conns[id] = &stream{c, id, s, peer, make([]byte, 32<<10), onClose}
	return id
}

func (s *server) allow(k key.NodePublic) bool {
	if servers[s.id] != s || s.revokedPeers[k] {
		return false
	}
	if s.peers[k] != nil {
		return true
	}
	if len(s.peers) >= s.limit+1 {
		return false
	}
	// Bound even clients that announce themselves but never open a stream.
	a := new(admission)
	s.peers[k] = a
	a.timeout = time.AfterFunc(30*time.Second, func() {
		if s.peers[k] == a && a.streams == 0 {
			s.drop(k)
		}
	})
	return true
}

func (s *server) drop(k key.NodePublic) {
	if a := s.peers[k]; a != nil {
		a.timeout.Stop()
		delete(s.peers, k)
		s.srv.DisconnectClient(k)
	}
}

func closeConn(id int) {
	c := conns[id]
	if c == nil {
		return
	}
	delete(conns, id)
	if s := c.owner; s != nil {
		s.active--
		if a := s.peers[c.peer]; a != nil {
			a.streams--
			if a.streams == 0 {
				s.drop(c.peer)
			}
		}
	}
	c.Close()
	if c.onClose != nil {
		c.onClose()
	}
}

func (s *server) close() {
	delete(servers, s.id)
	var ids []int
	for id, c := range conns {
		if c.owner == s {
			ids = append(ids, id)
		}
	}
	for _, id := range ids {
		closeConn(id)
	}
	for _, a := range s.peers {
		a.timeout.Stop()
	}
	if s.ln != nil {
		s.ln.Close()
	}
	s.srv.Close()
}

func (s *server) accept() {
	for {
		c, err := s.ln.Accept()
		if err != nil {
			return
		}
		k, ok := s.srv.PeerKey(c.RemoteAddr())
		a := s.peers[k]
		if !ok || servers[s.id] != s || a == nil || s.revokedPeers[k] || s.active >= s.limit || a.streams >= 1 {
			c.Close()
			if ok && (a == nil || a.streams == 0) {
				s.drop(k)
			}
			continue
		}
		a.timeout.Stop()
		a.streams++
		s.active++
		id := register(c, s, k, nil)
		js.Global().Call("__onTailcatAccept", s.id, id, k.ShortString())
	}
}

func listen(opts js.Value) (any, error) {
	limit := 3
	if v := opts.Get("maxClients"); v.Type() == js.TypeNumber {
		limit = min(6, max(1, v.Int()))
	}
	pk := tailcat.NewPrivateKey()
	pk.Public.RegionID = -1
	if pk.Public.PresharedKey.IsZero() {
		pk.Public.PresharedKey = tailcat.NewPresharedKey()
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	ci := pk.Public
	if err := ci.Expand(ctx, tailcat.ExpandForServer, tailcat.DERPMapURL(tailcat.DefaultDERPMapURL)); err != nil {
		return nil, err
	}
	if len(ci.Region) == 0 || ci.Region[0] == nil {
		return nil, errors.New("no relay available")
	}
	reg := ci.Region[0]
	pk.Public.RegionID = reg.RegionID
	pk.Public.Region = nil
	addr := string(pk.Public.Addr())
	if _, err := ValidateTailcatAddr(addr); err != nil {
		return nil, err
	}
	srv := &tailcat.Server{Key: pk.Private, PresharedKey: pk.Public.PresharedKey, Region: reg, Logf: logger.Discard}
	s := &server{id: handle(), limit: limit, srv: srv, peers: make(map[key.NodePublic]*admission), revokedPeers: make(map[key.NodePublic]bool)}
	servers[s.id] = s
	srv.AllowClient = s.allow
	ln, err := srv.Listen(ctx, "tcp", ":1")
	if err != nil {
		s.close()
		return nil, err
	}
	s.ln = ln
	go s.accept()
	return map[string]any{"serverId": s.id, "addr": addr, "regionId": int(reg.RegionID), "regionCode": reg.RegionCode}, nil
}

func pingUntil(ctx context.Context, cl *tailcat.Client) error {
	for ctx.Err() == nil {
		attempt, cancel := context.WithTimeout(ctx, 5*time.Second)
		_, err := cl.Ping(attempt)
		cancel()
		if err == nil {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(200 * time.Millisecond):
		}
	}
	return ctx.Err()
}

func dial(opts js.Value) (any, error) {
	addr := opts.Get("addr").String()
	if _, err := ValidateTailcatAddr(addr); err != nil {
		return nil, err
	}
	port := 1
	if v := opts.Get("port"); v.Type() == js.TypeNumber {
		port = v.Int()
	}
	if port < 1 || port > 65535 {
		return nil, errors.New("invalid port")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cl := &tailcat.Client{Server: tailcat.Addr(addr), Key: key.NewNode(), Logf: logger.Discard, DERPMapURL: tailcat.DefaultDERPMapURL}
	if err := pingUntil(ctx, cl); err != nil {
		cl.Close()
		return nil, err
	}
	c, err := cl.DialTCPPort(ctx, uint16(port))
	if err != nil {
		cl.Close()
		return nil, err
	}
	id := register(c, nil, key.NodePublic{}, func() { cl.Close() })
	return map[string]any{"connId": id}, nil
}

func read(id int) (any, error) {
	c := conns[id]
	if c == nil {
		return nil, nil
	}
	n, err := c.Read(c.buf)
	if n > 0 {
		dst := js.Global().Get("Uint8Array").New(n)
		js.CopyBytesToJS(dst, c.buf[:n])
		return dst, nil
	}
	if errors.Is(err, io.EOF) || errors.Is(err, net.ErrClosed) {
		return nil, nil
	}
	return nil, err
}

func write(id int, payload js.Value) (any, error) {
	c := conns[id]
	if c == nil {
		return nil, net.ErrClosed
	}
	b := make([]byte, payload.Length())
	js.CopyBytesToGo(b, payload)
	c.SetWriteDeadline(time.Now().Add(10 * time.Second))
	n, err := c.Write(b)
	if n != len(b) && err == nil {
		err = io.ErrShortWrite
	}
	return js.Undefined(), err
}

func makePromise(fn func() (any, error)) js.Value {
	handler := js.FuncOf(func(_ js.Value, a []js.Value) any {
		resolve, reject := a[0], a[1]
		go func() {
			v, err := fn()
			if err != nil {
				reject.Invoke(js.Global().Get("Error").New(err.Error()))
				return
			}
			resolve.Invoke(v)
		}()
		return nil
	})
	p := js.Global().Get("Promise").New(handler)
	defer handler.Release()
	return p
}

func main() {
	api := js.Global().Get("Object").New()
	bind := func(name string, fn func([]js.Value) any) {
		api.Set(name, js.FuncOf(func(_ js.Value, a []js.Value) any { return fn(a) }))
	}
	bind("validateAddr", func(a []js.Value) any {
		if _, err := ValidateTailcatAddr(a[0].String()); err != nil {
			return err.Error()
		}
		return ""
	})
	bind("listen", func(a []js.Value) any { return makePromise(func() (any, error) { return listen(a[0]) }) })
	bind("dial", func(a []js.Value) any { return makePromise(func() (any, error) { return dial(a[0]) }) })
	bind("connRead", func(a []js.Value) any { return makePromise(func() (any, error) { return read(a[0].Int()) }) })
	bind("connWrite", func(a []js.Value) any { return makePromise(func() (any, error) { return write(a[0].Int(), a[1]) }) })
	bind("connClose", func(a []js.Value) any { go closeConn(a[0].Int()); return nil })
	bind("kickPeer", func(a []js.Value) any {
		s, id := servers[a[0].Int()], a[1].Int()
		if c := conns[id]; s != nil && c != nil && c.owner == s {
			peer := c.peer
			if a[2].Bool() {
				s.revokedPeers[peer] = true
			}
			var ids []int
			for i, other := range conns {
				if other.owner == s && other.peer == peer {
					ids = append(ids, i)
				}
			}
			go func() {
				s.drop(peer)
				for _, i := range ids {
					closeConn(i)
				}
			}()
		}
		return nil
	})
	bind("serverClose", func(a []js.Value) any {
		if s := servers[a[0].Int()]; s != nil {
			go s.close()
		}
		return nil
	})
	js.Global().Set("__serialforgeTailcat", api)
	if ready := js.Global().Get("__onTailcatWasmReady"); ready.Type() == js.TypeFunction {
		ready.Invoke()
	}
	select {}
}
