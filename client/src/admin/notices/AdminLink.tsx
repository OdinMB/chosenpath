import type { MouseEvent, ReactNode } from "react";
import { useNavigate } from "react-router-dom";

/**
 * A link to another admin page: a real link (it can open in a new tab), which
 * a plain click follows inside the app. React Router's own Link doesn't type
 * check against this project's React types.
 */
export function AdminLink({ to, children }: { to: string; children: ReactNode }) {
  const navigate = useNavigate();
  const follow = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(to);
  };
  return (
    <a href={to} onClick={follow} className="text-sm font-medium text-primary-700 underline hover:text-primary-800">
      {children}
    </a>
  );
}
