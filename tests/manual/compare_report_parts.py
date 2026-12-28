"""Isolated I04 template and form checks. Run manually, independent of all Django projects."""
from html import unescape
import json
from pathlib import Path
import re
import sys
from time import perf_counter_ns
from types import SimpleNamespace
from unittest.mock import patch

from compare_generic_csv import module, offline, unused
from hashlib import sha256
from importlib.util import module_from_spec, spec_from_file_location

from django import get_version, setup
from django.conf import settings
from django.core.paginator import Paginator
from django.http import QueryDict
from django.template import Context, Engine

NAV = "05b07f7d0fcbc3a4017afd267ee2ee0b2d635fa529b163612e09bd4747d39ba9"
PAGING = "1147637cceceea429ad887894f19e87a96d5cc77780bdad1e84a49aaa26dd24c"
WIDGETS = "0b2c6fbbd52cc140d63ce265ea4732548bc32ef7493c893ce89163509bc109b8"


def reviewed(path, expected):
    if sha256(path.read_bytes()).hexdigest() != expected:
        raise RuntimeError("Reference changed")
    return path


def dependency(path, **attrs):
    return module("dojo." + path, **attrs)


def load(name, path, stubs):
    spec = spec_from_file_location(name, path)
    component = module_from_spec(spec)
    with patch.dict(sys.modules, {s.__name__: s for s in stubs}):
        spec.loader.exec_module(component)
    return component


def render_counts(template):
    request = SimpleNamespace(GET=QueryDict("severity=High&page=2&page_size=25"))
    results = {}
    for count in [85, 250, 251]:
        page = Paginator(range(count), 25).get_page(2)
        html = template.render(Context(dict(request=request, page=page, prefix="", page_size=True)))
        links = re.findall(r'href="\?([^"]+)"[^>]*role="menuitem"', html)
        queries = [QueryDict(unescape(query)) for query in links]
        assert all(q.get("severity") == "High" and q.get("page") == "2" for q in queries)
        sizes = [int(q.get("page_size")) for q in queries]
        assert sizes == [25, 50, 75, 100, 150] + ([250] if count > 250 else [])
        results[count] = sizes
    return results


def check_sections(widgets):
    blocks = [widgets.CoverPage(), widgets.TableOfContents(), widgets.WYSIWYGContent(), widgets.PageBreak()]
    assert [w.multiple for w in blocks] == ["false", "false", "true", "true"]
    heading = "مراجعة الصلاحيات"
    assert widgets.CoverPageForm({"heading": heading}).is_valid()
    assert not widgets.CoverPageForm({"heading": "x"*201}).is_valid()
    assert widgets.TableOfContentsForm({"heading": "الفهرس"}).is_valid()
    assert not widgets.WYSIWYGContentForm({"heading": heading}).is_valid()
    assert widgets.WYSIWYGContentForm({"heading": heading, "hidden_content": "A01"}).is_valid()
    assert "report-page-break" in blocks[-1].get_html()
    return [w.widget_class for w in blocks]


def main(root):
    if not __debug__:
        raise ValueError("Keep assertions enabled")
    sys.addaudithook(offline)
    settings.configure(USE_I18N=False, USE_TZ=True, SECRET_KEY="test-only")
    setup()
    nav = load("comparison_navigation", reviewed(root / "templatetags/navigation_tags.py", NAV),
               [dependency("product_type.queries", get_authorized_product_types=unused)])
    engine = Engine(libraries={"i18n": "django.templatetags.i18n"})
    engine.template_libraries["navigation_tags"] = nav.register
    template = engine.from_string(reviewed(root / "templates/dojo/paging_snippet.html", PAGING).read_text("utf8"))
    widgets = load("comparison_widgets", reviewed(root / "reports/widgets.py", WIDGETS), [
        dependency("endpoint.ui.filters", EndpointFilter=unused, EndpointFilterWithoutObjectLookups=unused),
        dependency("finding.ui.filters", ReportFindingFilter=unused, ReportFindingFilterWithoutObjectLookups=unused),
        dependency("labels", get_labels=lambda: None), dependency("location.feature", locations_enabled=unused),
        dependency("location.models", Location=unused), dependency("location.status", FindingLocationStatus=unused),
        dependency("models", Endpoint=unused, Finding=unused),
        dependency("reports.queries", prefetch_related_endpoints_for_report=unused,
                   prefetch_related_findings_for_report=unused),
        dependency("reports.ui.forms", CustomReportOptionsForm=unused), dependency("url.filters", URLFilter=unused),
        dependency("utils", get_page_items=unused, get_system_setting=unused, get_words_for_field=unused)])
    report = {"django": get_version(), "sha256": {"paging": PAGING, "navigation": NAV, "widgets": WIDGETS}}
    for key, function, arg in [("paging", render_counts, template), ("sections", check_sections, widgets)]:
        times = []
        for i in range(7):
            start = perf_counter_ns()
            result = function(arg)
            elapsed = perf_counter_ns() - start
            if i:
                times.append(elapsed)
        report[key] = {"times_ns": times, "last": result}
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main(Path(sys.argv[1]) / "dojo")
