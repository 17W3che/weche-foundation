# Importing people from CSV

Real people are loaded with a CSV file, not by hand. The 15 families already exist.

```
cd web
npm run people:import -- people.csv --dry-run   # check the file, write nothing
npm run people:import -- people.csv             # load it
```

The script uses the database in `DATABASE_URL` and nothing else (there is no option to point it elsewhere). It prints the counts and any errors, and exits with a non-zero code when the file has errors.

## Columns

The header row must contain exactly these columns (any order):

| Column | Required | Meaning |
| --- | --- | --- |
| `ref` | yes | Your own id for the row, such as `p1`. Unique within the file. |
| `family` | yes | Family name as in the app, for example `Margaret` (not "Margaret family"). Unknown names are an error. |
| `first_name` | yes | |
| `last_name` | yes | |
| `born_on` | no | `YYYY-MM-DD` or empty |
| `died_on` | no | `YYYY-MM-DD` or empty. Shown as "(late)" in the find-yourself list. |
| `household` | no | A free label. People in the same family with the same label share one household. Empty means no household. Labels only group rows in this file; the household number is assigned by the system. |
| `father_ref` | no | `ref` of the father, in the same family. May appear later in the file. |
| `mother_ref` | no | `ref` of the mother, in the same family. |
| `spouse_ref` | no | `ref` of the spouse, in the same family. List it on one row or both; one couple is stored once. |
| `married_on` | no | `YYYY-MM-DD`. Needs `spouse_ref`. |

Fields with commas or quotes are wrapped in double quotes (`"O""Neil"`). Blank lines are ignored.

## Example

```
ref,family,first_name,last_name,born_on,died_on,household,father_ref,mother_ref,spouse_ref,married_on
p1,Margaret,Samuel,Wanjiru,1948-04-02,2015-03-01,A,,,p2,1972-06-10
p2,Margaret,Grace,Wanjiru,1952-09-14,,A,,,p1,
p3,Margaret,Amina,Wanjiru,1980-01-20,,A,p1,p2,,
```

## Rules

- All or nothing. Every problem is collected with its line number; if there is any, nothing is written.
- Errors include: unknown family, missing name, bad date, duplicate or missing `ref`, a ref that is not in the file or belongs to a different family, a person pointing at themselves, wrong column count.
- Parent links are `parent` relationships (father or mother to child). A couple is stored as one `spouse` relationship, the lower `ref` first.
- Gender is not stored, so the app shows "Child of Samuel W. (late) and Grace W." rather than "Daughter of".
- The import is written in one transaction and recorded in the audit log as `people.imported` with counts only (no names).

## Running it again (idempotent)

Each person is remembered by `(family, ref)`. Running the same file again changes nothing: no duplicate people, households or relationships. If you change a name, date or household in the file and run it again, that person is updated. If you add a parent link, it is added.

The import only adds and updates. Removing a row from the file, or clearing a `father_ref`, does not delete the person or the old relationship; fix those by hand.

Keep `ref` values stable between runs. Changing a `ref` makes a new person.
