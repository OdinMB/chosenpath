import { Icons, Notification, PrimaryButton } from "components/ui";

interface StoryListLoadFailedProps {
  onRetry: () => void;
  /** The stories are being loaded again */
  isRetrying: boolean;
}

/**
 * Shown in place of a person's story list when it couldn't be loaded, so the
 * list isn't mistaken for one with no stories in it. An alert, so a screen
 * reader announces it.
 */
export function StoryListLoadFailed({
  onRetry,
  isRetrying,
}: StoryListLoadFailedProps) {
  return (
    <div role="alert">
      <Notification
        type="error"
        title="We couldn't load your stories"
        dismissible={false}
        message={
          <>
            <p>
              Your stories are still there. Check your connection and try
              again in a moment.
            </p>
            <PrimaryButton
              onClick={onRetry}
              isLoading={isRetrying}
              className="mt-3 min-h-[44px]"
              leftIcon={<Icons.Refresh className="h-4 w-4" />}
            >
              Retry
            </PrimaryButton>
          </>
        }
      />
    </div>
  );
}
