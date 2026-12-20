import { cx } from "../lib/utils";

interface LogoMarkProps {
  size?: number;
  className?: string;
}

/** Leafnote 的叶片印记：极简叶形 + 叶脉，用于标题栏、设置页与加载态。 */
export function LogoMark({ size = 20, className }: LogoMarkProps) {
  return (
    <span
      className={cx("logo-mark", className)}
      style={{ width: size, height: size, borderRadius: Math.max(5, Math.round(size * 0.3)) }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24" width={size * 0.78} height={size * 0.78} fill="none">
        <path
          d="M19.5 4.5C12.5 4.6 6.8 8.4 6.4 13.6c-.2 2.8 2 4.7 4.6 4 4.6-1.2 7.7-6 8.5-13.1Z"
          fill="currentColor"
        />
        <path
          d="M4.9 19.5c1.6-2.7 3.6-5.1 5.9-7.2 1.2-1.1 2.5-2.1 3.9-3"
          stroke="var(--logo-vein, #7e89f2)"
          strokeWidth="1.55"
          strokeLinecap="round"
        />
        <path
          d="M11.6 12.2c.2-1.5.8-2.9 1.8-4.1M12.7 11.2c1.1.2 2.2 0 3.1-.6"
          stroke="var(--logo-vein, #7e89f2)"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return <span className={cx("wordmark", className)}>Leafnote</span>;
}
