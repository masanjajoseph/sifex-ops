"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

export const AVATAR_UPDATED_EVENT = "sifex:avatar-updated";

interface UserAvatarProps {
  name?: string | null;
  src?: string | null;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}

const SIZE_CLASSES = {
  xs: "h-7 w-7 text-xs",
  sm: "h-8 w-8 text-xs",
  md: "h-10 w-10 text-sm",
  lg: "h-20 w-20 text-2xl",
} as const;

/** Displays the user's uploaded profile picture, with initials as fallback. */
export function UserAvatar({ name, src, size = "sm", className }: UserAvatarProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const initials =
    name
      ?.trim()
      .split(/\s+/)
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2) || "??";

  if (src && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt={name ? `${name}'s profile picture` : "Profile picture"}
        onError={() => setFailed(true)}
        className={cn(
          "shrink-0 rounded-full object-cover",
          SIZE_CLASSES[size],
          className,
        )}
      />
    );
  }

  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-blue-600 font-semibold text-white",
        SIZE_CLASSES[size],
        className,
      )}
    >
      {initials}
    </div>
  );
}
