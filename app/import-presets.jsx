// Import presets: map one vendor's people-export CSV headers to our canonical fields.
// Classic script; exposes window.IMPORT_PRESETS. Shape is the shared contract in
// SPEC-DATA-IMPORT-PHASE1: header match is case-insensitive + trimmed; `child` uses exactly ONE
// of { column+yes } | { fromRole+childRoles } | { fromDob }. Presets only PRE-TICK - the steward confirms.
// `safeguard` appears ONLY where the vendor's people export carries background-check status.
// Provenance: "verified" = header seen in the vendor's (or a migration partner's) own docs;
// "unverified" = best-documented guess, to be checked against a real export before relying on it.
// Many exports here are user-configurable (column picker), so a missing column just means no hint.
window.IMPORT_PRESETS = [
  // ChurchSuite (UK). Header names for the Address Book export were NOT retrievable (docs 403).
  // Child hint = DOB. Export carries no DBS status, so no safeguard column.
  { id: 'churchsuite', label: 'ChurchSuite',
    name: { combine: ['First name', 'Last name'] },   // unverified
    child: { fromDob: 'Date of birth' } },            // unverified

  // Planning Center People. 'Child' (values Child/Adult), 'Birthdate' and 'Background Check Cleared'
  // are verified as IMPORT-template headers (help.planningcenter.com "prepare a csv file for import");
  // the export-side names are assumed to match - unverified.
  { id: 'planningcenter', label: 'Planning Center',
    name: { combine: ['First Name', 'Last Name'] },   // unverified
    child: { column: 'Child', yes: ['child'] },       // header+value verified on import side
    safeguard: { column: 'Background Check Cleared', yes: ['yes', 'y', 'true', '1', 'cleared', 'passed'] } }, // import-side verified

  // Breeze. Docs say Family Role / Family ID columns are hidden from customer exports, so use DOB.
  // 'First Name'/'Last Name' seen in Breeze import docs; 'Birthdate' header unverified.
  { id: 'breeze', label: 'Breeze',
    name: { combine: ['First Name', 'Last Name'] },
    child: { fromDob: 'Birthdate' } },                // unverified

  // ChurchTrac. Names, 'Family Role', 'Birthday' and 'Notes' verified from ChurchTrac's import doc;
  // a partner doc says ChurchTrac CSV exports carry NO header row, so a steward may need to add one.
  // Role values for children are unverified.
  { id: 'churchtrac', label: 'ChurchTrac',
    name: { combine: ['First Name', 'Last Name'] },
    child: { fromRole: 'Family Role', childRoles: ['child', 'son', 'daughter', 'dependent'] }, // unverified values
    about: { column: 'Notes' } },

  // Servant Keeper. Export is a user-picked field list ("Select Fields"); labels not documented online.
  { id: 'servantkeeper', label: 'Servant Keeper',
    name: { combine: ['First Name', 'Last Name'] },   // unverified
    child: { fromDob: 'Birth Date' } },               // unverified

  // Realm (ACS). 'First Name', 'Last Name', 'Family Position', 'Date of Birth' verified from a
  // ChurchTeams migration guide for Realm exports. Position values for children are unverified.
  { id: 'realm', label: 'Realm (ACS)',
    name: { combine: ['First Name', 'Last Name'] },
    child: { fromRole: 'Family Position', childRoles: ['child', 'son', 'daughter', 'dependent'] } }, // values unverified

  // Elvanto. Exports are column-picker driven; no field labels found in docs.
  { id: 'elvanto', label: 'Elvanto',
    name: { combine: ['Firstname', 'Lastname'] },     // unverified
    child: { fromDob: 'Birthday' } },                 // unverified

  // Generic: one name column, plus today's literal "Child" column behaviour. No vendor mapping.
  { id: 'other', label: 'Other / plain name list',
    name: { column: 'Name' },
    child: { column: 'Child', yes: ['yes', 'y', 'true', '1', 'x'] } }
];
