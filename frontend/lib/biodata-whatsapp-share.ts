import { User } from "@/@types/user";
import {
  educationMediumOptions,
  marriedStatus,
  polygamyConsentOptions,
  professionOptions,
} from "@/staticData/all-data";
import { districts } from "@/staticData/districts";
import { upazilas } from "@/staticData/upazilas";
import { savedBiodataAddress } from "./biodata-address";
import { ageFromBirthDate, formatBirthDate } from "./birth-date";
import { defaultQuestions, readQuestionAnswer, type ProfileQuestion } from "./profile-questions";
import { profileQuestionOptions } from "./profile-question-options";
import { visiblePublicAnswer } from "./biodata-visible-answer";

export interface BiodataWhatsappGroup {
  id: "girls" | "boys";
  label: string;
  description: string;
  inviteUrl: string;
}

export const BIODATA_WHATSAPP_GROUPS: BiodataWhatsappGroup[] = [
  {
    id: "girls",
    label: "মেয়েদের গ্রুপ",
    description: "এই গ্রুপে পাত্রীর CV পাঠাতে পারবেন।",
    inviteUrl: "https://chat.whatsapp.com/Feorpv1yT9JAwpu93bkbvo?mode=gi_t",
  },
  {
    id: "boys",
    label: "ছেলেদের গ্রুপ",
    description: "এই গ্রুপে পাত্রের CV পাঠাতে পারবেন।",
    inviteUrl: "https://chat.whatsapp.com/BqVeBzM3ELL1a114s6bYyw?mode=gi_t",
  },
];

const banglaDigits = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];

const cleanText = (value?: string | null) =>
  value?.replace(/\s+/g, " ").trim() || "";

const formatLabelValueLine = (label: string, value?: string) => {
  const cleanedValue = cleanText(value);
  return cleanedValue ? `*${label}* ${cleanedValue}` : "";
};

const toBanglaDigits = (value: string | number) =>
  String(value).replace(/\d/g, (digit) => banglaDigits[Number(digit)]);

const joinNonEmpty = (
  values: Array<string | undefined>,
  separator = ", ",
) =>
  values
    .map((value) => cleanText(value))
    .filter(Boolean)
    .join(separator);

const getDistrictLabel = (district?: string) =>
  districts.find((item) => item.name === district)?.bn_name ||
  cleanText(district);

const getUpazilaLabel = (upazila?: string) =>
  upazilas.find((item) => item.name === upazila)?.bn_name ||
  cleanText(upazila);

const formatLocation = (
  addressText?: string,
  address?: User["address"],
  country?: string,
) => {
  const exactAddress = cleanText(addressText);
  if (exactAddress) return exactAddress;

  const location = joinNonEmpty([
    address?.area,
    cleanText(address?.cityCorporation) || getUpazilaLabel(address?.upazila),
    getDistrictLabel(address?.district),
  ]);

  return location
    ? joinNonEmpty([location, cleanText(country) || "Bangladesh"])
    : cleanText(country);
};

const formatAge = (age?: number) =>
  age ? `${toBanglaDigits(age)} বছর` : "";

const formatHeight = (height?: string | number) => {
  if (height === undefined || height === null || height === "") return "";

  const [feet, inches = "0"] = String(height).split(".");
  return `${toBanglaDigits(feet)} ফিট ${toBanglaDigits(inches)} ইঞ্চি`;
};

const formatMaritalStatus = (user: User) => {
  const schema = user.publicQuestionSchema || user.profileQuestionSchema || defaultQuestions;
  const questions = schema.questions.filter(q => {
    if (!q.enabled || (user.publicQuestionSchema && !q.showPublic) ||
      (q.gender !== "both" && q.gender !== user.gender)) return false;
    if (q.path) return q.path === "maritalStatus";
    // Gender-specific replacements can store the answer by question ID or legacy label.
    return [q.question, q.publicLabel, q.legacyKey].some(label =>
      /^(?:(?:পাত্রের|পাত্রীর|আপনার|নিজের|বর্তমান))*বৈবাহিকঅবস্থা$|^(?:(?:bride|groom)s?|your|current)?maritalstatus$/.test(
        (label || "").normalize("NFC").replace(/[\sঃ:?!।*'’]/g, "").toLowerCase(),
      ));
  }).sort((a, b) => Number(b.gender === user.gender) - Number(a.gender === user.gender) ||
    Number(b.path === "maritalStatus") - Number(a.path === "maritalStatus"));

  const format = (raw: unknown, question?: ProfileQuestion) => {
    const answer = visiblePublicAnswer(raw);
    if (answer === undefined || answer === null || answer === "") return "";
    const choices = question ? profileQuestionOptions(question, user.gender, user) : [];
    return (Array.isArray(answer) ? answer : [answer]).map(value =>
      choices.find(option => option.value === String(value))?.label ||
      marriedStatus.find(option => option.en === String(value))?.bn ||
      (typeof value === "string" ? cleanText(value) : ""),
    ).filter(Boolean).join(", ");
  };
  for (const question of questions) {
    const raw = Object.prototype.hasOwnProperty.call(user.publicAnswers || {}, question.id)
      ? user.publicAnswers?.[question.id] : readQuestionAnswer(user, question);
    // An explicitly cleared selection must not restore an older marital status.
    if (raw !== undefined) return format(raw, question);
  }
  return user.publicQuestionSchema ? "" : format(user.maritalStatus);
};

const formatEducationBackground = (user: User) =>
  cleanText(user.educationInfo?.educationBackground) ||
  educationMediumOptions.find(
    (item) => item.value === user.educationInfo?.educationMethod,
  )?.label ||
  cleanText(user.educationInfo?.educationMethod);

const formatEducationSummary = (user: User) => {
  const highestEducation = cleanText(user.educationInfo?.highestEducation);
  const subject = cleanText(user.educationInfo?.highestEducationGroup);

  if (!highestEducation) return "";

  return joinNonEmpty([
    highestEducation,
    subject ? `ইন ${subject}` : undefined,
  ], " ");
};

const formatProfession = (user: User) =>
  professionOptions.find((item) => item.value === user.occupational?.profession)
    ?.label || cleanText(user.occupational?.profession);

const formatFemaleMarriagePreference = (user: User) =>
  polygamyConsentOptions.find(
    (item) => item.value === user.marriageInformationWomen?.polygamyConsentOptions,
  )?.label || cleanText(user.marriageInformationWomen?.polygamyConsentOptions);

const formatMaleStudyJobPreference = (user: User) =>
  joinNonEmpty(
    [
      cleanText(user.marriageInformationMan?.allowWifeStudyAfterMarriage)
        ? `পড়াশোনা - ${cleanText(user.marriageInformationMan?.allowWifeStudyAfterMarriage)}`
        : undefined,
      cleanText(user.marriageInformationMan?.wifeJobAfterMarriage)
        ? `চাকরি - ${cleanText(user.marriageInformationMan?.wifeJobAfterMarriage)}`
        : undefined,
    ],
    ", ",
  );

interface BuildBiodataWhatsappTextOptions {
  includeContactNumber?: boolean;
}

const writeTextToClipboard = async (message: string) => {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
    return false;
  }

  try {
    await navigator.clipboard.writeText(message);
    return true;
  } catch {
    return false;
  }
};

export const buildBiodataWhatsappText = (
  user: User,
  origin: string,
  options: BuildBiodataWhatsappTextOptions = {},
) => {
  const { includeContactNumber = false } = options;
  const contactWhatsapp = includeContactNumber
    ? cleanText(user?.whatsapp) || cleanText(user?.phoneNumber)
    : "";
  const isFemale = user.gender === "female";
  const publicProfileId = cleanText(user.userId) || cleanText(user._id);
  const biodataNumber = publicProfileId || "N/A";
  const currentLocation = formatLocation(
    savedBiodataAddress(user, "presentAddress"),
    user.address,
    user.residenceCountry,
  );
  const permanentLocation = savedBiodataAddress(user, "permanentAddress");
  const profileUrl = publicProfileId
    ? `${origin}/biodata/${publicProfileId}`
    : origin;
  const lines = [
    "পাবলিক শর্ট সিভি",
    "",
    `${isFemale ? "🌿🍂" : "🌿🍁"} *${isFemale ? "পাত্রীর" : "পাত্রের"} বায়োডাটা নাম্বারঃ* ${biodataNumber}`,
    "",
    formatLabelValueLine("নামঃ", user.identityUnlocked===false?undefined:user.name),
    formatLabelValueLine("বয়সঃ", formatAge(ageFromBirthDate(user.dateOfBirth) ?? user.age)),
    formatLabelValueLine("বর্তমান অবস্থানঃ", currentLocation),
    formatLabelValueLine("স্থায়ী ঠিকানাঃ", permanentLocation),
    formatLabelValueLine("জন্ম তারিখঃ", formatBirthDate(user.dateOfBirth)),
    formatLabelValueLine(
      "শিক্ষাগত ব্যাকগ্রাউন্ডঃ",
      formatEducationBackground(user),
    ),
    formatLabelValueLine("পড়াশুনাঃ", formatEducationSummary(user)),
    formatLabelValueLine("পেশাঃ", formatProfession(user)),
    formatLabelValueLine(
      "উচ্চতাঃ",
      formatHeight(user.personalInformation?.height),
    ),
    formatLabelValueLine(
      "শারীরিক কাঠামোঃ",
      user.personalInformation?.physicalStructure,
    ),
    formatLabelValueLine("গায়ের রঙঃ", user.personalInformation?.skinTone),
    formatLabelValueLine(
      isFemale ? "পাত্রীর বৈবাহিক অবস্থাঃ" : "পাত্রের বৈবাহিক অবস্থাঃ",
      formatMaritalStatus(user),
    ),
    !isFemale ? formatLabelValueLine(
      "মাসিক আয়",
      user?.occupational?.salary
    ) : "",
    isFemale
      ? formatLabelValueLine(
          "আপনি কারোর ২য়/৩য়/৪র্থ স্ত্রী (মাসনা, সুলাছা, রুবা'আ) হতে রাজি আছেন কি নাঃ",
          formatFemaleMarriagePreference(user),
        )
      : "",
    !isFemale
      ? formatLabelValueLine(
          "বিয়ের পর স্ত্রীকে পর্দায় রাখতে পারবেন কি নাঃ",
          user.marriageInformationMan?.wifeVailAfterMarriage,
        )
      : "",
    !isFemale
      ? formatLabelValueLine(
          "স্ত্রীকে পড়াশোনা/চাকরি করতে দিতে চান কি নাঃ",
          formatMaleStudyJobPreference(user),
        )
      : "",
    formatLabelValueLine(
      isFemale ? "কেমন পাত্র চানঃ" : "কেমন পাত্রী চানঃ",
      user.expectedLifePartner?.expectedQuality,
    ),
    formatLabelValueLine("আপনার হোয়াটসঅ্যাপ নাম্বারঃ", contactWhatsapp),
    includeContactNumber ? formatLabelValueLine("মোবাইল নম্বর:",user.phoneNumber) : "",
    includeContactNumber ? formatLabelValueLine("অভিভাবকের নম্বর:",user.guardianPhone) : "",
    "",
    `*${isFemale ? "পাত্রীর" : "পাত্রের"} বিস্তারিত বায়োডাটা লিংকঃ*`,
    profileUrl,
  ];

  return lines.filter(Boolean).join("\n");
};

export const normalizeWhatsappPhoneNumber = (phoneNumber?: string) => {
  const digits = cleanText(phoneNumber).replace(/\D/g, "");

  if (!digits) return "";
  if (digits.startsWith("880")) return digits;
  if (digits.startsWith("0")) return `88${digits}`;
  if (digits.length === 10 && digits.startsWith("1")) return `880${digits}`;

  return digits;
};

export const buildBiodataWhatsappShareUrl = (user: User, origin: string) =>
  `https://wa.me/?text=${encodeURIComponent(
    buildBiodataWhatsappText(user, origin),
  )}`;

export const buildBiodataWhatsappShareUrlForNumber = (
  user: User,
  origin: string,
  phoneNumber?: string,
  options: BuildBiodataWhatsappTextOptions = {},
) => {
  const normalizedNumber = normalizeWhatsappPhoneNumber(phoneNumber);
  const message = encodeURIComponent(
    buildBiodataWhatsappText(user, origin, options),
  );

  return normalizedNumber
    ? `https://wa.me/${normalizedNumber}?text=${message}`
    : `https://wa.me/?text=${message}`;
};

export const copyBiodataWhatsappText = async (
  user: User,
  origin: string,
  options: BuildBiodataWhatsappTextOptions = {},
) => {
  const message = buildBiodataWhatsappText(user, origin, options);
  const copied = await writeTextToClipboard(message);

  return { copied, message };
};

export const openBiodataWhatsappGroupShare = async (
  user: User,
  origin: string,
  inviteUrl: string,
) => {
  const { copied, message } = await copyBiodataWhatsappText(user, origin, {
    includeContactNumber: true,
  });

  if (typeof window !== "undefined") {
    window.open(inviteUrl, "_blank", "noopener,noreferrer");
  }

  return { copied, message };
};
