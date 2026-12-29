import type { BackendEvent, ITailcatTransportBackend } from './TailcatWorkerClient';

type Endpoint = { peer: string; emit: (event: BackendEvent) => void };
type Server = { id: number; host: Endpoint; banned: Set<string> };
type Link = { server: Server; client: Endpoint };

// Paired, ordered streams. Tests can pause credit returns for just one peer.
export class InMemoryTailcatHub {
  private next = 0;
  private servers = new Map<string, Server>();
  private links = new Map<number, Link>();
  readonly paused = new Set<number>();
  private held = new Map<number, Uint8Array[]>();
  resume(id: number) {
    this.paused.delete(id);
    for (const bytes of this.held.get(id) ?? [])
      this.links.get(id)?.server.host.emit({ type: 'data', connId: id, bytes });
    this.held.delete(id);
  }
  readonly disposed = new Set<string>();
  dials = 0;
  private close(connId: number) {
    const link = this.links.get(connId);
    if (!link) return;
    this.links.delete(connId);
    this.held.delete(connId);
    queueMicrotask(() => {
      link.server.host.emit({ type: 'closed', connId });
      link.client.emit({ type: 'closed', connId });
    });
  }
  factory = (emit: Endpoint['emit']): ITailcatTransportBackend => {
    const endpoint: Endpoint = { peer: 'node-' + ++this.next, emit };
    const closeServer = (id: number) => {
      for (const [addr, s] of this.servers) {
        if (s.id !== id || s.host !== endpoint) continue;
        this.servers.delete(addr);
        for (const [cid, l] of this.links) if (l.server === s) this.close(cid);
      }
    };
    return {
      init: async () => {},
      validateAddr: async () => '',
      listen: async () => {
        const serverId = ++this.next,
          addr = 'tcInMemoryServer' + serverId;
        this.servers.set(addr, { id: serverId, host: endpoint, banned: new Set() });
        return { serverId, addr, regionId: 304, regionCode: 'test' };
      },
      dial: async (addr) => {
        this.dials++;
        const server = this.servers.get(addr);
        if (!server || server.banned.has(endpoint.peer)) throw Error('链接已失效');
        const connId = ++this.next;
        this.links.set(connId, { server, client: endpoint });
        server.host.emit({ type: 'accept', serverId: server.id, connId, peer: endpoint.peer });
        return { connId };
      },
      write: async (connId, bytes) => {
        const link = this.links.get(connId);
        if (!link) throw Error('连接已关闭');
        if (this.paused.has(connId) && link.client === endpoint) {
          const held = this.held.get(connId) ?? [];
          held.push(bytes.slice());
          this.held.set(connId, held);
          return;
        }
        const dst = link.client === endpoint ? link.server.host : link.client;
        const copy = bytes.slice();
        queueMicrotask(() => dst.emit({ type: 'data', connId, bytes: copy }));
      },
      closeConn: (id) => this.close(id),
      kickPeer: (serverId, id, ban) => {
        const l = this.links.get(id);
        if (!l || l.server.id !== serverId) return;
        if (ban) l.server.banned.add(l.client.peer);
        this.close(id);
      },
      closeServer,
      dispose: () => {
        this.disposed.add(endpoint.peer);
        for (const s of this.servers.values()) closeServer(s.id);
        for (const [id, l] of this.links) if (l.client === endpoint) this.close(id);
      },
    };
  };
}
