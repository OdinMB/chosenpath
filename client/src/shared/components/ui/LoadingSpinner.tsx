interface LoadingSpinnerProps {
  size?: "small" | "medium" | "large";
  message?: string;
  messageSize?: "normal" | "large";
  /** What a screen reader hears when no message is shown */
  label?: string;
}

export function LoadingSpinner({
  size = "medium",
  message,
  messageSize = "normal",
  label = "Loading...",
}: LoadingSpinnerProps) {
  const sizeClasses = {
    small: "h-8 w-8",
    medium: "h-16 w-16",
    large: "h-24 w-24",
  };

  const messageSizeClasses = {
    normal: "text-primary-700",
    large: "text-primary-700 text-lg md:text-xl font-medium",
  };

  return (
    <div role="status" className="flex flex-col items-center justify-center">
      <div
        aria-hidden="true"
        className={`animate-spin rounded-full ${sizeClasses[size]} border-4 border-primary-100 border-t-accent border-r-secondary`}
      ></div>
      {message ? (
        <p className={`mt-4 ${messageSizeClasses[messageSize]}`}>{message}</p>
      ) : (
        <span className="sr-only">{label}</span>
      )}
    </div>
  );
}
