// Import presets: map one vendor's people-export CSV headers to our canonical fields.
// Classic script; exposes window.IMPORT_PRESETS. Shape is the shared contract in
// SPEC-DATA-IMPORT-PHASE1: header match is case-insensitive + trimmed; `child` uses exactly ONE
// of { column+yes } | { fromRole+childRoles } | { fromDob }. Presets only PRE-TICK - the steward confirms.
// `safeguard` appears ONLY where the vendor's people export carries background-check status.
// Provenance (2026-12-16 header research): // CONFIRMED = seen in a migration partner's guide for a real export (Realm only);
// // LIKELY = best-documented guess, NOT checked against a real export; // unverified = weaker still. Where a guess is wrong the
// steward fixes it in the column-remap step of the importer (SetupAccountsModal), which is the real safety net.
// Many exports here are user-configurable (column picker), so a missing column just means no hint.
window.IMPORT_PRESETS = [
  // ChurchSuite (UK). Header names for the Address Book export were NOT retrievable (docs 403), so the casing and wording
  // below are LIKELY, not confirmed. NO family-role column exists, so the child hint is DOB only. No DBS status in the
  // export, so no safeguard column.
  { id: 'churchsuite', label: 'ChurchSuite',
    name: { combine: ['First Name', 'Last Name'] },   // LIKELY (unverified)
    child: { fromDob: 'Date of Birth' } },            // LIKELY (unverified)

  // Planning Center People. 'Child' (values Child/Adult), 'Birthdate' and 'Background Check Cleared'
  // are verified as IMPORT-template headers (help.planningcenter.com "prepare a csv file for import");
  // the export-side names are assumed to match - unverified.
  { id: 'planningcenter', label: 'Planning Center',
    name: { combine: ['First Name', 'Last Name'] },   // unverified
    child: { column: 'Child', yes: ['child'] },       // header+value verified on import side
    safeguard: { column: 'Background Check Cleared', yes: ['yes', 'y', 'true', '1', 'cleared', 'passed'] } }, // import-side verified

  // Breeze. A family-role column is likely NOT in the export, so do not rely on one; the child hint is DOB. A 'Grade'
  // column exists in Breeze but is not used here (it is school year, not age). All LIKELY, not checked on a real export.
  { id: 'breeze', label: 'Breeze',
    name: { combine: ['First Name', 'Last Name'] },   // LIKELY
    child: { fromDob: 'Birthdate' } },                // LIKELY (one word)

  // ChurchTrac. Names, 'Family Role', 'Birthday' and 'Notes' verified from ChurchTrac's import doc;
  // a partner doc says ChurchTrac CSV exports carry NO header row, so a steward may need to add one.
  // Role values for children are unverified.
  { id: 'churchtrac', label: 'ChurchTrac',
    name: { combine: ['First Name', 'Last Name'] },
    child: { fromRole: 'Family Role', childRoles: ['child', 'son', 'daughter', 'dependent'] }, // unverified values
    about: { column: 'Notes' } },

  // Servant Keeper. Export is a user-picked field list ("Select Fields"); labels not documented online. DOB is 'Birth Date'
  // (two words) - LIKELY. A 'Relationship' role column may exist but its child value is unknown, so it is not used.
  { id: 'servantkeeper', label: 'Servant Keeper',
    name: { combine: ['First Name', 'Last Name'] },   // LIKELY (unverified)
    child: { fromDob: 'Birth Date' } },               // LIKELY (unverified)

  // Realm (ACS). CONFIRMED: name = 'First Name' + 'Last Name'; child = 'Family Position' = Child (Head / Spouse / Other are
  // adults). Legacy ACS People Suite exports may spell the name columns 'FirstName'/'LastName' - NOT added as a preset
  // (unverified); the importer's column-remap step covers that file.
  { id: 'realm', label: 'Realm (ACS)',
    name: { combine: ['First Name', 'Last Name'] },   // CONFIRMED
    child: { fromRole: 'Family Position', childRoles: ['child'] } },   // CONFIRMED

  // Elvanto. Exports are column-picker driven. The on-screen label form ('First Name'/'Last Name'/'Birthday') is used here
  // - LIKELY. Elvanto's API / import keys are firstname / lastname / birthday; a file using those is handled by the
  // column-remap step (header match is case-insensitive but NOT space-insensitive, so 'firstname' != 'First Name').
  { id: 'elvanto', label: 'Elvanto',
    name: { combine: ['First Name', 'Last Name'] },   // LIKELY
    child: { fromDob: 'Birthday' } },                 // LIKELY

  // Generic: one name column, plus today's literal "Child" column behaviour. No vendor mapping.
  { id: 'other', label: 'Other / plain name list',
    name: { column: 'Name' },
    child: { column: 'Child', yes: ['yes', 'y', 'true', '1', 'x'] } }
];
