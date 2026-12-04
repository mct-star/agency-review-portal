"use client";

interface TrialBannerProps {
  daysRemaining: number;
}

export default function TrialBanner({ daysRemaining }: TrialBannerProps) {
  const urgency = daysRemaining <= 2;

  return (
    <div
      className={`flex flex-nowrap items-center justify-between gap-x-3 px-4 py-1.5 text-sm md:px-8 md:py-2 ${
        urgency
          ? "bg-amber-50 border-b border-amber-200 text-amber-800"
          : "bg-violet-50 border-b border-violet-200 text-violet-900"
      }`}
    >
      <p className="min-w-0 leading-snug">
        <span className="font-semibold">
          {daysRemaining === 1
            ? "1 day left"
            : `${daysRemaining} days left`}
        </span>{" "}
        in your free trial.{" "}
        {urgency && "Talk to us to keep everything working."}
      </p>
      <a
        href="mailto:mct@agencybristol.com?subject=Content%20platform%20plan"
        className={
          urgency
            ? "inline-flex min-h-[44px] shrink-0 items-center rounded-md bg-amber-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-amber-700"
            : "inline-flex min-h-11 shrink-0 items-center text-sm font-semibold text-violet-900 underline underline-offset-2 transition-colors md:justify-center md:rounded-lg md:border md:border-violet-300 md:bg-transparent md:px-4 md:py-2 md:font-medium md:no-underline md:hover:bg-violet-100"
        }
      >
        Talk to us about your plan
      </a>
    </div>
  );
}
