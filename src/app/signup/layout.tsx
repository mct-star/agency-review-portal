import localFont from "next/font/local";

// The signup page sits outside the (app) layout, so it loads the workspace font itself.
const font = localFont({ src: "../../../public/fonts/Jost-variable-latin.woff2", variable: "--font-workspace", weight: "100 900", display: "swap" });

export default function SignupLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${font.variable} font-[family-name:var(--font-workspace)]`}>{children}</div>;
}
