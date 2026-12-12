"use client";

import { useEffect } from "react";
import { rememberListFilter } from "./list-filter-memory";

// The write half of the list-filter memory (see `docs/filtered-lists.md`).
// Mounted once by each list page, with the applied query string minus the page: a
// remembered list reopens on page one. It renders nothing.
export function RememberListFilter({ pathname, search }: { pathname: string; search: string }) {
  useEffect(() => {
    rememberListFilter(pathname, search);
  }, [pathname, search]);
  return null;
}
