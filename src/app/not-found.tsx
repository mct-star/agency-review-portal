import Link from "next/link";
import localFont from "next/font/local";

// The 404 page sits outside the (app) layout, so it loads the workspace font itself.
const font = localFont({ src: "../../public/fonts/Jost-variable-latin.woff2", variable: "--font-workspace", weight: "100 900", display: "swap" });

export default function NotFound() {
  return (
    <div className={`${font.variable} ${font.className} flex min-h-screen items-center justify-center bg-[#f8f7f2]`}>
      <div className="text-center max-w-md px-6">
        <p className="text-7xl font-semibold text-[#6f47bd]">404</p>
        <h1 className="mt-4 text-xl font-bold text-[#1d2021]">Page not found</h1>
        <p className="mt-2 text-sm text-[#626363]">
          The page you are looking for does not exist or has been moved.
        </p>
        <div className="mt-6 flex items-center justify-center gap-3">
          <Link
            href="/home"
            className="inline-flex min-h-11 items-center rounded-lg bg-[#6f47bd] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#593598] transition-colors"
          >
            Go to Dashboard
          </Link>
          <Link
            href="/"
            className="inline-flex min-h-11 items-center rounded-lg border border-[#c4c6bd] px-5 py-2.5 text-sm font-medium text-[#424846] hover:bg-[#f5f4ef] transition-colors"
          >
            Home
          </Link>
        </div>
        <p className="mt-8 text-xs text-[#626363]">
          You have the expertise. We give you the time to share it.
        </p>
      </div>
    </div>
  );
}
