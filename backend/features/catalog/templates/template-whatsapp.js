/**
 * The fields and review steps of a WhatsApp registration form template.
 */

var TemplateWhatsapp = (function () {
  /**
   * Makes the fields about the student of a WhatsApp registration.
   *
   * @return {!Array<!Object>} Email, name, phone and code.
   */
  function personFields_() {
    return [
      TemplateFields.field(
        "email",
        "email",
        { en: "Email", ar: "البريد الإلكتروني" },
        { role: "email" },
      ),
      TemplateFields.field(
        "name",
        "arabic_name",
        { en: "Full name", ar: "الاسم رباعي" },
        {
          role: "name",
          minParts: TemplateFields.NAME_PARTS,
          help: TemplateFields.nameHelp(),
        },
      ),
      TemplateFields.field(
        "phone",
        "phone",
        { en: "Phone number", ar: "رقم التليفون" },
        { role: "phone" },
      ),
      TemplateFields.field(
        "code",
        "code",
        { en: "Code in your timetable", ar: "الكود اللي في الجدول" },
        { role: "code", length: TemplateFields.CODE_LENGTH },
      ),
    ];
  }

  /**
   * Makes the fields about the study and timetable of a WhatsApp
   * registration.
   *
   * @return {!Array<!Object>} Level, major, group, section and timetable.
   */
  function studyFields_() {
    return [
      TemplateFields.field(
        "level",
        "select",
        { en: "Level / year", ar: "المستوى / الفرقة" },
        { list: "levels" },
      ),
      TemplateFields.field("major", "select", { en: "Major", ar: "التخصص" }, { list: "majors" }),
      TemplateFields.field(
        "group",
        "select",
        { en: "Group", ar: "الجروب" },
        {
          list: "groups",
          help: {
            en: "Pick A if your timetable includes Chemistry, B if it does not",
            ar: "اختار A لو الجدول فيه كيمياء، و B لو مفيهوش",
          },
        },
      ),
      TemplateFields.field(
        "section",
        "select",
        { en: "Section number", ar: "رقم السكشن" },
        {
          list: "wa_sections",
          help: {
            en: "The number next to TH in your timetable, for example 21 in 1B-TH21",
            ar: "الرقم اللي جنب TH في جدولك",
          },
        },
      ),
      TemplateFields.field(
        "schedule",
        "drive_link",
        { en: "Screenshot of your timetable", ar: "صورة الجدول بتاعك" },
        {
          role: "link",
          kinds: ["file"],
          help: {
            en: "A Google Drive link showing your full name and code",
            ar: "لينك Drive ظاهر فيه الاسم والكود",
          },
        },
      ),
    ];
  }

  /**
   * Makes the default review configuration of a WhatsApp registration form.
   *
   * @return {!Object} Sequential timetable check and group match steps.
   */
  function reviewConfig_() {
    return {
      sequential: true,
      steps: [
        { id: "schedule", label: { en: "Timetable check", ar: "مراجعة الجدول" } },
        { id: "group", label: { en: "Group match", ar: "مطابقة الجروب" } },
      ],
    };
  }

  return {
    personFields: personFields_,
    studyFields: studyFields_,
    reviewConfig: reviewConfig_,
  };
})();
