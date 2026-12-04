"use client";

interface TrialBannerProps {
  daysRemaining: number;
}

export default function TrialBanner({ daysRemaining }: TrialBannerProps) {
  const urgency = daysRemaining <= 2;

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-1.5 text-sm md:px-8 md:py-2 ${
        urgency
          ? "bg-amber-50 border-b border-amber-200 text-amber-800"
          : "bg-violet-50 border-b border-violet-200 text-violet-900"
      }`}
    >
      <p className="leading-snug">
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
            : "workspace-button workspace-button-secondary shrink-0 !min-h-11 !border-violet-300 !bg-transparent !px-4 !py-2 !text-violet-900 hover:!bg-violet-100"
        }
      >
        Talk to us about your plan
      </a>
    </div>
  );
}
