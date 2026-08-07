import transparentLogo from "../../assets/atc-logo-transparent.png";
import whiteLogo from "../../assets/atc-logo-white.png";

type BrandLogoProps = {
  variant?: "transparent" | "white";
  className?: string;
  alt?: string;
};

export default function BrandLogo({ variant = "transparent", className = "", alt = "ALPHA TRADE CENTRE" }: BrandLogoProps) {
  const logoSource = variant === "white" ? whiteLogo : transparentLogo;
  const classes = ["brandLogo", className].filter(Boolean).join(" ");

  return <img className={classes} src={logoSource} alt={alt} width={1400} height={1355} decoding="async" />;
}
