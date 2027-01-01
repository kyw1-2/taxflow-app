import {
  Baby, Banknote, BookOpen, BriefcaseBusiness, Building2, Car, CreditCard, FileSpreadsheet, FileText, Gift, Glasses, GraduationCap, HandCoins, HandHeart, HeartPulse,
  House, Image, Landmark, type LucideIcon, Megaphone, Monitor, Package, PiggyBank, Plane, Receipt, Repeat, Search, ShieldCheck, ShoppingBag, Smartphone,
  Sprout, Store, Truck, Umbrella, UserRound, Users, UtensilsCrossed, Wallet, Zap,
} from "lucide-react";
import type { AccountCode, DeductCategory, Saving } from "@taxflow/tax-core";

export type Tone = "blue" | "green" | "orange" | "red" | "purple" | "teal" | "grey";
export type Look = [LucideIcon, Tone];

/** 목록 왼쪽의 작은 그림. 글자가 같은 뜻을 말하므로 화면 낭독기에는 숨긴다. */
export function Tile({ look: [Icon, tone] }: { look: Look }) {
  return <span className={`tile ${tone}`} aria-hidden><Icon size={22} strokeWidth={2} /></span>;
}

export const ACCOUNT_LOOK: Record<AccountCode, Look> = {
  sales: [Store, "blue"], goods: [ShoppingBag, "orange"], payroll: [Users, "teal"], tax: [Landmark, "grey"], rent: [Building2, "purple"],
  interest: [HandCoins, "red"], entertain: [UtensilsCrossed, "red"], donation: [HandHeart, "red"], vehicle: [Car, "teal"], fee: [Repeat, "purple"],
  supplies: [Package, "orange"], welfare: [UtensilsCrossed, "green"], shipping: [Truck, "teal"], ads: [Megaphone, "red"], travel: [Plane, "teal"],
  comms: [Smartphone, "purple"], utility: [Zap, "orange"], insurance: [Umbrella, "green"], books: [BookOpen, "green"], etc: [Receipt, "grey"], asset: [Monitor, "purple"],
};
export const PERSONAL_USE: Look = [UserRound, "grey"];
export const PAY_LOOK: Look = [Wallet, "blue"];

const DEDUCT: [RegExp, Look][] = [
  [/^glasses/, [Glasses, "teal"]], [/^(medical|postnatal)/, [HeartPulse, "red"]], [/^(education|uniform)/, [GraduationCap, "purple"]], [/^(rent|housing)/, [House, "purple"]],
  [/^(donation|political|hometown)/, [HandHeart, "red"]], [/^(pension|retirement|personalPension|youthFund|employeeStock|growthFund)/, [PiggyBank, "green"]], [/^(insurance|yellow)/, [Umbrella, "orange"]],
];
export const deductLook = (category: DeductCategory): Look => DEDUCT.find(([name]) => name.test(category))?.[1] ?? [CreditCard, "blue"];

const SAVING: Record<string, Look> = {
  pension: [PiggyBank, "green"], "yellow-umbrella": [Umbrella, "orange"], children: [Baby, "orange"], dependents: [Users, "teal"], "family-extra": [Users, "teal"], "life-event": [Users, "teal"], parents: [Users, "teal"],
  review: [Search, "blue"], "pay-report": [Users, "teal"], withholding: [Users, "teal"], "cash-receipt-switch": [Receipt, "green"], "simple-receipt": [Receipt, "purple"], "health-insurance": [HeartPulse, "red"],
  couple: [Users, "teal"], incentive: [HandCoins, "green"], "other-income": [HandCoins, "orange"], "bad-debt": [Receipt, "orange"], "rent-cut": [House, "purple"], "business-account": [Wallet, "blue"], hiring: [Users, "blue"], "national-pension": [ShieldCheck, "blue"], startup: [Sprout, "green"], bookkeeping: [BookOpen, "purple"], "simple-rate": [BookOpen, "blue"], depreciation: [Monitor, "purple"], efile: [Monitor, "blue"],
  glasses: [Glasses, "teal"], housing: [House, "purple"], rent: [House, "purple"], hometown: [Gift, "red"], "small-business": [Store, "teal"], "small-company": [BriefcaseBusiness, "teal"],
};
const CREDIT: [RegExp, Look][] = [
  [/카드/, [CreditCard, "blue"]], [/의료/, [HeartPulse, "red"]], [/보험/, [Umbrella, "orange"]], [/연금/, [PiggyBank, "green"]], [/기부/, [HandHeart, "red"]],
  [/교육/, [GraduationCap, "purple"]], [/월세|주택|청약/, [House, "purple"]], [/자녀|출산/, [Baby, "orange"]], [/신고/, [Monitor, "blue"]],
];
export const savingLook = ({ id, title }: Saving): Look => SAVING[id] ?? CREDIT.find(([name]) => name.test(title))?.[1] ?? [Banknote, "green"];

export const fileLook = (ext: string): Look => ["xlsx", "xls", "csv"].includes(ext) ? [FileSpreadsheet, "green"] : ext === "pdf" ? [FileText, "red"] : [Image, "blue"];
