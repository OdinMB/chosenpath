import { useState } from "react";
import { apiClient } from "shared/apiClient";
import { countEvent } from "shared/siteStats";

export function useNewsletter() {
  const [isNewsletterModalOpen, setIsNewsletterModalOpen] = useState(false);

  const handleSubscribe = async (email: string) => {
    try {
      await apiClient.post("/newsletter/subscribe", { email });
      countEvent("Newsletter sign-up", {});
    } catch (error) {
      // Re-throw the error - apiClient already handles error responses
      if (error instanceof Error) {
        throw error;
      } else {
        throw new Error("An unknown error occurred");
      }
    }
  };

  const openNewsletterModal = () => {
    setIsNewsletterModalOpen(true);
  };

  const closeNewsletterModal = () => {
    setIsNewsletterModalOpen(false);
  };

  return {
    isNewsletterModalOpen,
    openNewsletterModal,
    closeNewsletterModal,
    handleSubscribe,
  };
}
