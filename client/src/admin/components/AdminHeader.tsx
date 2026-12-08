import { Tabs } from "components/ui";
import { useNavigate, useLocation } from "react-router-dom";
import { noticesBadge } from "../notices/noticeFormat";
import { useUnseenNotices } from "../notices/useUnseenNotices";

type AdminTab =
  | "templates"
  | "carousel"
  | "stories"
  | "users"
  | "feedback"
  | "system"
  | "notices";

const TAB_ITEMS: { id: AdminTab; label: string }[] = [
  { id: "templates", label: "Worlds" },
  { id: "carousel", label: "Carousel" },
  { id: "stories", label: "Stories" },
  { id: "users", label: "Users" },
  { id: "feedback", label: "Feedback" },
  { id: "system", label: "System" },
  { id: "notices", label: "Notices" },
];

export const AdminHeader = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const unseen = useUnseenNotices(location.pathname);

  // The section after /admin/; nested routes (templates/:id, notices/push) keep their tab
  const getActiveTab = (): AdminTab => {
    const segments = location.pathname.split("/").filter(Boolean);
    const adminIndex = segments.indexOf("admin");
    const section = adminIndex >= 0 ? segments[adminIndex + 1] : undefined;
    return TAB_ITEMS.find((item) => item.id === section)?.id ?? "templates";
  };

  const handleTabChange = (tab: AdminTab) => {
    navigate(`/admin/${tab}`);
  };

  const badge = noticesBadge(unseen);
  const items = TAB_ITEMS.map((item) =>
    item.id === "notices" && badge ? { ...item, badge } : item
  );

  return (
    <header className="">
      <Tabs
        items={items}
        activeTab={getActiveTab()}
        onTabChange={handleTabChange}
        variant="submenu"
      />
    </header>
  );
};
