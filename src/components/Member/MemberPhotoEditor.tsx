'use client';

import { useEffect, useRef, useState } from 'react';
import MemberAvatar from './MemberAvatar';
import { memberPhotoFile } from '@/lib/member-photo-file';

export default function MemberPhotoEditor({ memberId, gender }: { memberId: string; gender?: string }) {
  const [version, setVersion] = useState(0);
  const [photo, setPhoto] = useState<Blob>();
  const [preview, setPreview] = useState<string>();
  const [cameraOpen, setCameraOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  const endpoint = '/api/admin/members/' + encodeURIComponent(memberId) + '/photo';

  useEffect(() => {
    if (!photo) {
      setPreview(undefined);
      return;
    }
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  useEffect(() => {
    if (!cameraOpen) return;
    const player = video.current;
    let stream: MediaStream | undefined;
    let disposed = false;

    async function openCamera() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        if (disposed || !player) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        player.srcObject = stream;
      } catch {
        if (disposed) return;
        setCameraOpen(false);
        setError('Camera unavailable. Allow camera access or choose a local photo.');
      }
    }

    void openCamera();
    return () => {
      disposed = true;
      stream?.getTracks().forEach(track => track.stop());
    };
  }, [cameraOpen]);

  async function selectPhoto(file: Blob) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      setPhoto(await memberPhotoFile(file));
      setCameraOpen(false);
    } catch {
      setError('Could not read the photo. Choose a JPG or PNG file.');
    } finally {
      setBusy(false);
    }
  }

  function capture() {
    const player = video.current;
    if (!player?.videoWidth) {
      setError('Wait for the camera preview before taking a photo.');
      return;
    }
    const canvas = document.createElement('canvas');
    const ratio = Math.min(1, 640 / Math.max(player.videoWidth, player.videoHeight));
    canvas.width = Math.max(1, Math.round(player.videoWidth * ratio));
    canvas.height = Math.max(1, Math.round(player.videoHeight * ratio));
    const context = canvas.getContext('2d');
    if (!context) return;
    context.drawImage(player, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(blob => {
      if (blob) void selectPhoto(blob);
      else setError('Could not capture the photo. Try again.');
    }, 'image/jpeg', 0.9);
  }

  async function savePhoto() {
    if (!photo) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const form = new FormData();
      form.set('photo', photo, 'member.jpg');
      const response = await fetch(endpoint, { method: 'POST', body: form });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save the photo.');
      setVersion(Date.now());
      setPhoto(undefined);
      setMessage(result.message);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save the photo.');
    } finally {
      setBusy(false);
    }
  }

  const control = 'rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-50';

  return (
    <section aria-label="Member profile photo" className="space-y-3 rounded-xl border border-slate-200 p-4">
      <h2 className="text-sm font-semibold text-slate-900">Member profile photo</h2>
      <div className="flex flex-wrap items-center gap-3">
        <MemberAvatar gender={gender} src={preview || endpoint + '?v=' + version} alt="Member photo" className="h-20 w-20 rounded-xl" />
        <div className="flex flex-wrap gap-2">
          <label className={control + ' cursor-pointer focus-within:ring-2 focus-within:ring-sky-600'}>
            Upload photo
            <input type="file" accept="image/*" className="sr-only" disabled={busy} onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void selectPhoto(file);
            }} />
          </label>
          <button type="button" className={control} disabled={busy || cameraOpen} onClick={() => {
            setError('');
            setCameraOpen(true);
          }}>Open camera</button>
          {photo && (
            <>
              <button type="button" className={control} disabled={busy} onClick={() => void savePhoto()}>Save photo</button>
              <button type="button" className={control} disabled={busy} onClick={() => setPhoto(undefined)}>Discard photo</button>
            </>
          )}
        </div>
      </div>
      {cameraOpen && (
        <div className="space-y-2">
          <video ref={video} autoPlay playsInline muted className="max-h-64 rounded-lg bg-slate-900" />
          <div className="flex gap-2">
            <button type="button" className={control} disabled={busy} onClick={capture}>Take photo</button>
            <button type="button" className={control} onClick={() => setCameraOpen(false)}>Close camera</button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
      {message && <p role="status" className="text-sm text-emerald-800">{message}</p>}
    </section>
  );
}
