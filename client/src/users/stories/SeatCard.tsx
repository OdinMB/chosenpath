import type { ComponentType, SVGAttributes } from "react";
import { QRCodeSVG as QRCodeSVGTypedForReact19 } from "qrcode.react";
import type { SeatCardData } from "./seatCards";

// qrcode.react sits at the workspace root, where its types resolve the root's
// React 19 types, whose components the client's React 18 JSX types reject.
// Only the type is restated here; the component is the library's.
const QRCodeSVG = QRCodeSVGTypedForReact19 as unknown as ComponentType<
  {
    value: string;
    size?: number;
    level?: "L" | "M" | "Q" | "H";
    marginSize?: number;
    title?: string;
  } & SVGAttributes<SVGSVGElement>
>;

/** "Seat 2 of 3", or nothing for a story with one seat. */
function seatLabel(card: SeatCardData): string | null {
  return card.seatCount > 1 ? `Seat ${card.seatNumber} of ${card.seatCount}` : null;
}

/**
 * One printable seat card: the story's number (when it was started together
 * with others) and title, when its batch started (when its World was started
 * in more than one), the seat (when the story has more than one), the seat code, its join link and a QR code of the
 * link, both clickable. It never breaks across printed pages.
 */
export function SeatCard({ card }: { card: SeatCardData }) {
  const seat = seatLabel(card);
  const story = card.storyNumber === null ? null : `Story ${card.storyNumber}`;
  const heading = [story, seat].filter(Boolean).join(" · ");
  return (
    <article
      className="break-inside-avoid flex items-center gap-4 p-4 bg-white border border-primary-200 rounded-lg print:rounded-none print:border-dashed print:border-gray-400"
      aria-label={[
        "Seat card",
        story?.toLowerCase(),
        card.batchStart && `started ${card.batchStart}`,
        seat?.toLowerCase(),
        `code ${card.code}`,
      ]
        .filter(Boolean)
        .join(", ")}
    >
      {/* Real links, so a PDF saved from the print dialog keeps them
          clickable. The QR code's link is for the mouse only: the text link
          below is the one keyboards and screen readers get. */}
      <a
        href={card.joinLink}
        target="_blank"
        rel="noopener noreferrer"
        tabIndex={-1}
        aria-hidden="true"
        className="block flex-shrink-0"
      >
        <QRCodeSVG
          value={card.joinLink}
          size={112}
          level="M"
          marginSize={0}
          title={`QR code for ${card.joinLink}`}
          className="block"
        />
      </a>
      <div className="min-w-0 space-y-1 font-lora">
        {heading && (
          <p className="text-xs uppercase tracking-wide text-primary-600">
            {heading}
          </p>
        )}
        <h3 className="text-sm font-medium text-primary-800 truncate">
          {card.storyTitle}
        </h3>
        {card.batchStart && (
          <p className="text-xs text-primary-600">Started {card.batchStart}</p>
        )}
        <p className="font-mono text-2xl font-semibold tracking-widest text-primary-900">
          {card.code}
        </p>
        <p className="text-xs text-primary-700 break-all">
          {/* A new tab, so a click on screen leaves the cards open */}
          <a
            href={card.joinLink}
            target="_blank"
            rel="noopener noreferrer"
            className="focus:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
          >
            {card.joinLink}
          </a>
        </p>
        <p className="text-xs text-primary-600">
          Scan the code, or type it on the home page. No account needed.
        </p>
      </div>
    </article>
  );
}
