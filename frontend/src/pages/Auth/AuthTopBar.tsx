import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft } from "lucide-react";
import { LanguageSwitcher } from "../../components/LanguageSwitcher";
import { isNativeApp } from "../../utils/native";

/** Top of the sign-in / sign-up cards: back to the home page and the language switch. */
export function AuthTopBar({ language = true }: { language?: boolean }) {
  const { t } = useTranslation();
  // The Android app has no marketing page — "/" would only bounce back here.
  const showHome = !isNativeApp();
  if (!showHome && !language) return null;
  return (
    <div className="auth-top-bar">
      {showHome ? (
        <Link to="/" className="auth-back-home">
          <ArrowLeft size={16} /> {t("auth.backHome")}
        </Link>
      ) : (
        <span />
      )}
      {language && <LanguageSwitcher />}
    </div>
  );
}
