"""Small, versioned comparison records produced inside the database export snapshot."""
from django.db import connection

# The relation/column names are fixed server constants, never manifest values.
GROUPS = {
    "authorization": ("account","authorization","assignment","engagement","client"),
    "publications": ("report","report_version","report_correction"),
    "deadlines": ("followup_cycle","risk_acceptance","followup_assignment","verification"),
    "work": ("task","operation","job"),
}


def statement(*,has_pdf=True):
    """Hash a stable order rather than transferring potentially large identity lists."""
    parts = []
    for kind, tables in GROUPS.items():
        members = []
        for table in tables:
            suffix = "||':'||effect_key::text||':'||state" if table=="job" else ""
            where = " WHERE queue <> 'archives'" if table=="job" else ""
            members.append(f"SELECT '{table}' AS relation,id,version::text{suffix} AS revision FROM k_{table}{where}")
        if kind=="work":
            members.append("SELECT 'effect',id,effect_key::text||':'||result_ref::text FROM k_effect")
        if kind=="publications" and has_pdf:
            # A PDF can be issued after the Word edition, without changing its revision.
            members.append("SELECT 'report_pdf',id,edition_id::text||':'||sha256||':'||"
                           "(content IS NULL)::text FROM k_report_pdf")
        source = " UNION ALL ".join(members)
        parts.append(
            f"SELECT '{kind}',encode(sha256(convert_to(coalesce(string_agg("
            "relation||':'||id::text||':'||revision,',' ORDER BY relation COLLATE \"C\",id),''),"
            f"'UTF8')),'hex') FROM ({source}) AS members"
        )
    return " UNION ALL ".join(parts)


def snapshot():
    """All groups share a single statement snapshot. During export this is pg_dump's snapshot."""
    with connection.cursor() as cursor:
        cursor.execute(statement())
        return dict(cursor.fetchall())
