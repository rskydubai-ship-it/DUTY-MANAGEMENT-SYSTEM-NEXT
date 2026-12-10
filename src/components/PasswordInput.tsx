"use client";

import React, { useState } from "react";
import { Eye, EyeOff } from "lucide-react";

export interface PasswordInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "size"> {
  /** Optional leading icon rendered inside the left edge of the input */
  leftIcon?: React.ReactNode;
  /** Input vertical sizing variant matching existing Liquid Glass forms */
  inputSize?: "compact" | "medium" | "default";
  /** Optional wrapper className */
  wrapperClassName?: string;
}

export default function PasswordInput({
  leftIcon,
  inputSize = "default",
  className = "",
  wrapperClassName = "",
  disabled,
  ...rest
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);

  const isCompact = inputSize === "compact";
  const paddingClasses = isCompact
    ? `${leftIcon ? "pl-8" : "pl-3"} pr-10 py-2 text-xs rounded-xl`
    : inputSize === "medium"
      ? `${leftIcon ? "pl-10" : "pl-4"} pr-12 py-2.5 text-sm rounded-2xl`
      : `${leftIcon ? "pl-10" : "pl-4"} pr-12 py-3 text-sm rounded-2xl`;

  const buttonClasses = isCompact
    ? "right-1 h-7 w-7 rounded-lg"
    : "right-1.5 h-9 w-9 rounded-xl";

  const iconClasses = isCompact ? "w-3.5 h-3.5" : "w-4 h-4";

  return (
    <div className={`relative w-full min-w-0 ${wrapperClassName}`.trim()}>
      {leftIcon && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute top-1/2 -translate-y-1/2 flex items-center justify-center text-slate-400 ${
            isCompact ? "left-2.5" : "left-3.5"
          }`}
        >
          {leftIcon}
        </span>
      )}

      <input
        {...rest}
        type={visible ? "text" : "password"}
        disabled={disabled}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        className={`w-full min-w-0 lg-input lg-password-input text-slate-900 dark:text-white placeholder:text-slate-400 ${paddingClasses} ${className}`.trim()}
      />

      <button
        type="button"
        disabled={disabled}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setVisible((prev) => !prev)}
        aria-label={visible ? "Hide password" : "Show password"}
        aria-pressed={visible}
        title={visible ? "Hide password" : "Show password"}
        className={`absolute top-1/2 -translate-y-1/2 flex items-center justify-center text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-cyan-200 hover:bg-slate-900/5 dark:hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${buttonClasses}`}
      >
        {visible ? (
          <EyeOff className={iconClasses} aria-hidden="true" />
        ) : (
          <Eye className={iconClasses} aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
