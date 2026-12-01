// 멀티플레이 서버 연결 (같은 주소의 /ws)
import type { ClientMsg, ServerMsg } from './protocol';

export function wsUrl() {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
}

export class NetClient {
  private ws: WebSocket;
  private closedByMe = false;
  open = false;

  constructor(
    private onMsg: (m: ServerMsg) => void,
    private onClose: (reason: 'failed' | 'lost' | 'closed') => void,
    onOpen: () => void,
  ) {
    this.ws = new WebSocket(wsUrl());
    this.ws.onopen = () => { this.open = true; onOpen(); };
    this.ws.onmessage = (e) => {
      try { this.onMsg(JSON.parse(String(e.data))); } catch (err) { console.error(err); }
    };
    this.ws.onclose = () => {
      const was = this.open;
      this.open = false;
      if (!this.closedByMe) this.onClose(was ? 'lost' : 'failed');
      else this.onClose('closed');
    };
  }

  send(m: ClientMsg) {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  close() {
    this.closedByMe = true;
    this.ws.close();
  }
}
