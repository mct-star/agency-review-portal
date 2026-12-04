"use client";

import { useEffect, useState } from "react";

/** Seconds since this mounted, updated each second. Real time, not an estimate. */
export default function ElapsedSeconds() {
  const [started] = useState(() => Date.now());
  const [now, setNow] = useState(started);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return <>{Math.floor((now - started) / 1000)} s</>;
}
