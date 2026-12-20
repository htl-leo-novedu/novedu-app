"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { fetchMediaAudio } from "@/lib/media-actions";

function filename(title: string) {
  const name = title
    .replace(/[^\p{L}\p{N} _-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  return `${name || "Podcast"}.mp3`;
}

// Each ready entry is immutable. A new ID gets a fresh element and URL.
export function MediaPlayer(props: { id: string; title: string }) {
  return <Player key={props.id} {...props} />;
}

function Player({ id, title }: { id: string; title: string }) {
  const audio = useRef<HTMLAudioElement>(null);
  const transfer = useRef<Promise<string | null> | null>(null);
  const url = useRef<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [showPlayer, setShowPlayer] = useState(false);

  useEffect(() => {
    const player = audio.current;
    return () => {
      player?.pause();
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = null;
    };
  }, []);

  function load() {
    if (transfer.current) return transfer.current;
    setLoading(true);
    setError("");
    const pending = fetchMediaAudio(id)
      .catch(() => null)
      .then((bytes) => {
        if (!audio.current) return null;
        setLoading(false);
        if (!bytes) {
          transfer.current = null;
          setError("Audio unavailable. Try again.");
          return null;
        }
        url.current = URL.createObjectURL(new Blob([bytes], { type: "audio/mpeg" }));
        return url.current;
      });
    transfer.current = pending;
    return pending;
  }

  async function play() {
    const src = await load();
    const player = audio.current;
    if (!src || !player) return;
    if (player.src !== src) player.src = src;
    setShowPlayer(true);
    // Browsers can require a second gesture after the download.
    await player.play().catch(() => {});
  }
  async function download() {
    const src = await load();
    if (!src || src !== url.current) return;
    const link = document.createElement("a");
    link.href = src;
    link.download = filename(title);
    link.click();
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {!showPlayer ? (
        <Button size="sm" onClick={play}>
          Play
        </Button>
      ) : null}
      {/* biome-ignore lint/a11y/useMediaCaption: My Media provides the full script. */}
      <audio
        ref={audio}
        aria-label={title}
        hidden={!showPlayer}
        className="max-w-full"
        controls
        preload="none"
      />
      <Button size="sm" variant="outline" onClick={download}>
        Download
      </Button>
      <span role="status" className="text-sm text-foreground/70">
        {loading ? "Loading audio…" : error}
      </span>
    </div>
  );
}
