import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useLanguage } from "../../i18n";

type PasswordFieldProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, "type">;

export default function PasswordField(props: PasswordFieldProps) {
  const { t } = useLanguage();
  const [visible, setVisible] = useState(false);
  const toggleLabel = visible ? t("hidePassword") : t("showPassword");

  return <div className="loginInput passwordField">
    <input {...props} type={visible ? "text" : "password"} />
    <button className="passwordToggle" type="button" aria-label={toggleLabel} title={toggleLabel} onClick={() => setVisible(current => !current)}>
      {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
    </button>
  </div>;
}
