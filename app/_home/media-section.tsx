import Link from "next/link";
import { LocalTime } from "@/app/local-time";
import { MediaPlayer } from "@/components/media-player";
import { latestMedia } from "@/lib/media-store";
import { cn } from "@/lib/utils";
import {
  HOME_CARD,
  HOME_CARD_PAD,
  HOME_MUTED,
  HOME_SECTION_HEAD,
  HOME_SECTION_TITLE,
} from "./home-ui";

export async function MediaSection({ userId }: { userId: string }) {
  const recordings = await latestMedia(userId);
  return (
    <section aria-labelledby="home-media" className={cn(HOME_CARD, HOME_CARD_PAD)}>
      <div className={HOME_SECTION_HEAD}>
        <h2 className={HOME_SECTION_TITLE} id="home-media">
          My Media
        </h2>
        <Link href="/media" className="text-sm font-medium underline">
          View all
        </Link>
      </div>
      {!recordings?.length ? (
        <p className={HOME_MUTED}>
          {recordings
            ? "Your latest podcasts will appear here. Open your library to check progress or retry a recording."
            : "Recordings are temporarily unavailable."}
        </p>
      ) : (
        <ul className="divide-y divide-foreground/10">
          {recordings.map(({ id, title, readyAt }) => (
            <li key={id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="font-medium wrap-anywhere">{title}</p>
                <span className={HOME_MUTED}>
                  <LocalTime seconds={readyAt ? readyAt.getTime() / 1000 : null} dateOnly />
                </span>
              </div>
              <MediaPlayer id={id} title={title} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
