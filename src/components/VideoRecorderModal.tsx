import React, { useEffect, useRef, useState } from 'react';
import { Circle, Square, Video, X } from 'lucide-react';

interface VideoRecorderModalProps {
  onClose: () => void;
  onRecorded: (blob: Blob) => void;
}

export const VideoRecorderModal: React.FC<VideoRecorderModalProps> = ({ onClose, onRecorded }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 320 }, height: { ideal: 240 }, facingMode: 'user' },
          audio: true,
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      } catch {
        if (active) {
          setError('Camera/microphone access was denied. You can also upload a short video file instead.');
        }
      }
    })();

    return () => {
      active = false;
      recorderRef.current?.stop();
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => {
      setSeconds((s) => {
        if (s >= 5) {
          stopRecording();
          return 6;
        }
        return s + 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  const startRecording = () => {
    if (!streamRef.current) return;
    chunksRef.current = [];
    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
      ? 'video/webm;codecs=vp8,opus'
      : 'video/webm';

    const rec = new MediaRecorder(streamRef.current, {
      mimeType,
      videoBitsPerSecond: 180_000,
      audioBitsPerSecond: 32_000,
    });
    rec.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunksRef.current.push(ev.data);
    };
    rec.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: mimeType });
      if (blob.size > 0) {
        onRecorded(blob);
      }
    };
    recorderRef.current = rec;
    rec.start();
    setSeconds(0);
    setRecording(true);
  };

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    setRecording(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm bg-white rounded-3xl overflow-hidden shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="zoviyo-gradient px-5 py-3.5 text-white flex items-center justify-between">
          <span className="font-display font-bold text-base flex items-center gap-2">
            <Video className="w-4 h-4" /> Quick Encrypted Video Note
          </span>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {error ? (
            <div className="rounded-2xl bg-red-50 border border-red-200 p-4 text-xs text-red-700">
              {error}
            </div>
          ) : (
            <div className="relative rounded-2xl overflow-hidden bg-black aspect-[4/3]">
              <video
                ref={videoRef}
                autoPlay
                muted
                playsInline
                className="w-full h-full object-cover"
              />
              {recording && (
                <div className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-black/65 text-white text-xs font-mono-code">
                  REC 00:0{seconds} / 00:06
                </div>
              )}
            </div>
          )}

          <p className="text-xs text-[#6E6267] text-center">
            Record up to 6 seconds. Encrypted with AES-256-GCM before sending.
          </p>

          {!error && (
            <button
              type="button"
              onClick={recording ? stopRecording : startRecording}
              className={`w-full h-12 rounded-2xl font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer text-white ${
                recording ? 'bg-[#C8233F]' : 'zoviyo-gradient'
              }`}
            >
              {recording ? (
                <>
                  <Square className="w-4 h-4 fill-white" /> Stop & Send Video
                </>
              ) : (
                <>
                  <Circle className="w-4 h-4 fill-white" /> Start Recording
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
