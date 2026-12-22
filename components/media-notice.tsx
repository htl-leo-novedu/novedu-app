import Link from "next/link";

export function MediaNotice({ compact = false }: { compact?: boolean }) {
  const notice = (
    <p className="text-sm text-foreground/70">
      Novedu saves the script and recording in your personal library until you delete them or your
      account is removed. Azure Speech processes the script and may send it outside your region. The
      teacher who created the code can export the conversation with the podcast title and script,
      even in an anonymous activity. Deleting the recording leaves the script in the conversation
      data. Only you can open your library and download the MP3.
    </p>
  );
  if (!compact) return notice;
  return (
    <div className="px-5">
      <div className="mx-auto w-full max-w-3xl py-1 text-sm text-foreground/70">
        Podcasts use Azure Speech and are saved in{" "}
        <Link className="underline" href="/media">
          My Media
        </Link>
        .{" "}
        <details className="inline open:block">
          <summary className="inline cursor-pointer underline">Learn more</summary>
          {notice}
        </details>
      </div>
    </div>
  );
}
