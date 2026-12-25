"use client";

import { useState } from "react";
import { CopyIcon, EyeIcon } from "@/components/icons";
import { ImageLightbox } from "@/components/image-lightbox";
import { RowActions } from "@/components/list/row-actions";

// One image row's actions: "View image" opens the SAME lightbox the quiz / tutor content
// images use, "Copy name" gives what an activity YAML refers to. `url` is the app's own
// byte route for that image version, fetched with the session cookie; null when there is
// nothing to view.
export function ImageRowActions({
  name,
  url,
  credit,
}: {
  name: string;
  url: string | null;
  credit: string | null;
}) {
  // `null` until the first click: every row would otherwise load its full image. After
  // that the lightbox stays mounted, so closing it hands the focus back to the row.
  const [open, setOpen] = useState<boolean | null>(null);

  return (
    <>
      <RowActions
        label={`Actions for ${name}`}
        items={[
          ...(url === null
            ? []
            : [
                {
                  kind: "button" as const,
                  label: "View image",
                  onSelect: () => setOpen(true),
                  icon: <EyeIcon />,
                },
              ]),
          { kind: "copy-text", label: "Copy name", text: name, icon: <CopyIcon /> },
        ]}
      />
      {open === null || url === null ? null : (
        <ImageLightbox
          image={{ url, alt: name, credit: credit ?? undefined }}
          open={open}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
