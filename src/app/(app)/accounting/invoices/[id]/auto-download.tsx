"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";

/** Starts the PDF download once (after "Post & download PDF"), then drops ?download from the URL so a reload doesn't repeat it. */
export function AutoDownload({ href }: { href: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const a = document.createElement("a");
    a.href = href;
    a.download = "";
    document.body.appendChild(a);
    a.click();
    a.remove();
    router.replace(pathname, { scroll: false });
  }, [href, pathname, router]);
  return null;
}
