import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff } from 'lucide-react';
import { database, ref, onValue, onDisconnect, push, set, remove } from '../utils/firebase';

async function publishDescription(pc, description, destination, active) {
  await pc.setLocalDescription(description);
  if (pc.iceGatheringState !== 'complete') {
    await new Promise(resolve => {
      const finish = () => {
        clearTimeout(timer);
        pc.removeEventListener('icegatheringstatechange', check);
        resolve();
      };
      const check = () => { if (pc.iceGatheringState === 'complete') finish(); };
      const timer = setTimeout(finish, 8000);
      pc.addEventListener('icegatheringstatechange', check);
      check();
    });
  }
  if (active()) await set(destination, pc.localDescription.toJSON());
}

function VoiceSession({ roomCode, media, report }) {
  const peersRef = useRef(new Map());
  const trackRef = useRef(null);
  useEffect(() => {
    trackRef.current = media?.getAudioTracks()[0] || null;
    for (const peer of peersRef.current.values()) {
      peer.sender?.replaceTrack(trackRef.current).catch(() => report('Could not send microphone audio. Reload the room to reconnect.'));
    }
  }, [media, report]);
  useEffect(() => {
    let closed = false;
    const members = ref(database, `karaoke-rooms/${roomCode}/voiceSessions`);
    const self = push(members);
    const peers = peersRef.current;
    let unsubscribe = () => {};
    const fail = () => { if (!closed) report('Voice connection failed. Reload the room to reconnect.'); };
    function drop(id) {
      const peer = peers.get(id);
      if (!peer) return;
      peers.delete(id);
      peer.pc.close();
      peer.audio.pause();
      peer.audio.srcObject = null;
    }
    async function synchronize(id, signal) {
      let peer = peers.get(id);
      const caller = self.key < id;
      if (!peer) {
        if (!caller && !signal) return;
        const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
        const audio = new Audio();
        const sender = caller ? pc.addTransceiver(trackRef.current || 'audio', { direction: 'sendrecv' }).sender : null;
        peer = { pc, audio, sender, answered: false };
        peers.set(id, peer);
        pc.ontrack = event => {
          audio.srcObject = event.streams[0] || new MediaStream([event.track]);
          audio.play().catch(() => { if (!closed) report('Tap Enable sound to hear voice chat.', audio); });
        };
        pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') fail(); };

        const destination = ref(database, `karaoke-rooms/${roomCode}/voiceSessions/${self.key}/signals/${id}`);
        const active = () => !closed && peers.get(id) === peer;
        if (caller) {
          await publishDescription(pc, await pc.createOffer(), destination, active);
        } else {
          await pc.setRemoteDescription(signal);
          const audioChannel = pc.getTransceivers().find(channel => channel.receiver.track.kind === 'audio');
          audioChannel.direction = 'sendrecv';
          peer.sender = audioChannel.sender;
          await peer.sender.replaceTrack(trackRef.current);
          await publishDescription(pc, await pc.createAnswer(), destination, active);
        }
      } else if (caller && signal?.type === 'answer' && !peer.answered) {
        peer.answered = true;
        await peer.pc.setRemoteDescription(signal);
      }
    }
    async function join() {
      await onDisconnect(self).remove();
      if (closed) return;
      await set(self, { online: true });
      if (closed) return;
      unsubscribe = onValue(members, snapshot => {
        const users = snapshot.val() || {};
        for (const id of peers.keys()) if (!users[id]) drop(id);
        for (const [id, member] of Object.entries(users)) {
          if (id !== self.key) synchronize(id, member.signals?.[self.key]).catch(fail);
        }
      }, fail);
    }
    join().catch(fail);
    return () => {
      closed = true;
      unsubscribe();
      for (const id of peers.keys()) drop(id);
      remove(self).catch(() => {});
    };
  }, [roomCode, report]);
  return null;
}

export default function SecretVoice({ roomCode }) {
  const local = useRef(null);
  const mounted = useRef(false);
  const waitingAudio = useRef(new Set());
  const [media, setMedia] = useState(null);
  const [muted, setMuted] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [connected, setConnected] = useState(false);
  const report = useRef((text, audio) => {
    if (audio) waitingAudio.current.add(audio);
    setMessage(text);
  }).current;
  useEffect(() => {
    mounted.current = true;
    const stop = onValue(ref(database, '.info/connected'), snapshot => setConnected(snapshot.val() === true));
    return () => {
      mounted.current = false;
      stop();
      local.current?.getTracks().forEach(track => track.stop());
    };
  }, []);
  async function toggle() {
    if (media) {
      media.getAudioTracks().forEach(track => { track.enabled = muted; });
      setMuted(!muted);
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true }, video: false });
      if (!mounted.current) { stream.getTracks().forEach(track => track.stop()); return; }
      local.current = stream;
      setMedia(stream);
      setMuted(false);
    } catch { setMessage('Could not open your microphone. Check microphone permissions and try again.'); }
    finally { if (mounted.current) setBusy(false); }
  }
  const label = muted ? 'Unmute microphone' : 'Mute microphone';
  const Icon = muted ? MicOff : Mic;
  return <aside className="fixed bottom-4 right-4 z-50 flex max-w-64 flex-col items-end gap-2">
    {connected && <VoiceSession roomCode={roomCode} media={media} report={report} />}
    {message && <span role="status" className="rounded bg-black p-2 text-sm">{message}</span>}
    {waitingAudio.current.size > 0 && <button onClick={async () => {
      for (const audio of waitingAudio.current) {
        if (audio.srcObject) { try { await audio.play(); } catch { continue; } }
        waitingAudio.current.delete(audio);
      }
      if (!waitingAudio.current.size) setMessage('');
    }}>Enable sound</button>}

    <button type="button" disabled={busy} title={label} aria-label={label} onClick={toggle}
      className={`rounded-full border border-white/30 p-3 shadow-lg ${muted ? 'bg-slate-800' : 'bg-emerald-700'}`}><Icon size={22} /></button>
  </aside>;
}
