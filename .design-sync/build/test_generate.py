"""
Pins down the parts of generate.py whose mistakes no screenshot shows: the stylesheet's dark rules
moved from the system's colour scheme to the page's `data-theme`, the contrast check, and the
declarations copied into index.d.ts.

Run with:  python3 -m unittest discover -s .design-sync/build -p 'test_*.py'
"""

import importlib.util
import pathlib
import unittest

_spec = importlib.util.spec_from_file_location(
    "generate", pathlib.Path(__file__).with_name("generate.py"))
generate = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(generate)

# lightningcss's light-dark() switch, as `npm run build:ds` writes it.
SWITCH = ("html{--lightningcss-light:initial;--lightningcss-dark: ;color-scheme:light dark}"
          "@media (prefers-color-scheme:dark){html{--lightningcss-light: ;--lightningcss-dark:initial}}")


class FollowDataTheme(unittest.TestCase):

    def test_a_dark_rule_applies_under_the_dark_theme(self):
        css = generate.follow_data_theme(
            SWITCH + ".a{color:red}@media (prefers-color-scheme:dark){.a{color:pink}}")
        self.assertIn(".a{color:red}[data-theme=dark] .a{color:pink}", css)

    def test_each_selector_of_a_list_gets_the_theme(self):
        css = generate.follow_data_theme(
            SWITCH + "@media (prefers-color-scheme:dark){.a,.b>i{color:pink}}")
        self.assertIn("[data-theme=dark] .a,[data-theme=dark] .b>i{color:pink}", css)

    def test_a_comma_inside_parentheses_does_not_split_the_selector(self):
        css = generate.follow_data_theme(
            SWITCH + "@media (prefers-color-scheme:dark){.a:is(.b,.c){color:pink}}")
        self.assertIn("[data-theme=dark] .a:is(.b,.c){color:pink}", css)

    def test_every_rule_of_a_dark_block_gets_the_theme(self):
        css = generate.follow_data_theme(
            SWITCH + "@media (prefers-color-scheme:dark){.a{color:pink}.b{color:navy}}")
        self.assertIn("[data-theme=dark] .a{color:pink}[data-theme=dark] .b{color:navy}", css)

    def test_light_dark_follows_the_theme_not_the_system(self):
        css = generate.follow_data_theme(SWITCH)
        self.assertIn("html{--lightningcss-light:initial;--lightningcss-dark: ;color-scheme:light}", css)
        self.assertIn("html[data-theme=dark]{--lightningcss-light: ;--lightningcss-dark:initial;"
                      "color-scheme:dark}", css)

    def test_nothing_follows_the_system_afterwards(self):
        css = generate.follow_data_theme(
            SWITCH + "@media (prefers-color-scheme:dark){.a{color:pink}}.c{margin:0}")
        self.assertNotIn("prefers-color-scheme", css)
        self.assertTrue(css.endswith(".c{margin:0}"))

    def test_a_stylesheet_without_the_switch_is_refused(self):
        # Without it, light-dark() would follow the system while everything else follows the page.
        with self.assertRaises(ValueError):
            generate.follow_data_theme(".a{color:red}")

    def test_a_nested_rule_in_a_dark_block_is_refused(self):
        with self.assertRaises(ValueError):
            generate.follow_data_theme(
                SWITCH + "@media (prefers-color-scheme:dark){@supports (x:y){.a{color:pink}}}")


class Contrast(unittest.TestCase):

    def test_black_on_white_is_21_to_1(self):
        self.assertAlmostEqual(generate.ratio("#000", "#ffffff"), 21.0, places=2)

    def test_a_colour_on_itself_is_1_to_1(self):
        self.assertAlmostEqual(generate.ratio("#7eae2a", "#7eae2a"), 1.0, places=2)

    def test_the_order_of_the_colours_does_not_matter(self):
        self.assertAlmostEqual(generate.ratio("#767676", "#fff"), generate.ratio("#fff", "#767676"))

    def test_a_pair_under_its_floor_is_reported_with_its_theme(self):
        values = {"text": {"light": "#777777", "dark": "#eeeeee"},
                  "bg": {"light": "#ffffff", "dark": "#111111"}}
        self.assertEqual(generate.contrast_failures(values, [("text", "bg", 4.5)]),
                         ["light: text on bg"])

    def test_a_pair_exactly_at_its_floor_passes(self):
        values = {"a": {"light": "#767676", "dark": "#767676"},
                  "b": {"light": "#ffffff", "dark": "#ffffff"}}
        floor = generate.ratio("#767676", "#ffffff")
        self.assertEqual(generate.contrast_failures(values, [("a", "b", floor)]), [])

    def test_a_floor_can_differ_per_theme(self):
        values = {"danger": {"light": "#b42318", "dark": "#f3685e"},
                  "raised": {"light": "#f2f2f2", "dark": "#383838"}}
        floors = {"light": 4.5, "dark": 3.7}
        self.assertEqual(generate.contrast_failures(values, [("danger", "raised", floors)]), [])
        self.assertEqual(generate.contrast_failures(values, [("danger", "raised", {"light": 4.5, "dark": 4.5})]),
                         ["dark: danger on raised"])


class Exported(unittest.TestCase):

    def test_a_semicolon_in_the_doc_comment_does_not_end_the_type(self):
        text = ("/** The components only call these; nothing else. */\n"
                "export type Actions = {\n  open: (id: string) => void;\n};\nexport type Next = 1;\n")
        self.assertEqual(generate.exported(text, "Actions"), text[:text.index("\nexport type Next")])

    def test_a_line_comment_inside_the_type_is_kept_whole(self):
        text = "export type A = {\n  // one; two\n  b: string;\n};\n"
        self.assertEqual(generate.exported(text, "A"), text.rstrip("\n"))

    def test_an_arrow_does_not_close_a_brace(self):
        text = "export type F = { run: () => Promise<void>; };\n"
        self.assertEqual(generate.exported(text, "F"), text.rstrip("\n"))



class SharedImports(unittest.TestCase):

    def test_imports_the_shared_types_a_card_uses_in_alphabetical_order(self):
        props = "export type P = { task: Task; onSave: (c: TaskEdit) => void; files?: Attachment[] };"
        self.assertEqual(
            generate.shared_imports(props, ["Attachment", "Task", "TaskEdit", "TaskState"]),
            "import type { Attachment, Task, TaskEdit } from '../index';\n")

    def test_a_name_inside_a_longer_one_is_not_imported(self):
        props = "export type P = { edit: TaskEditing };"
        self.assertEqual(generate.shared_imports(props, ["Task", "TaskEdit"]), "")

    def test_a_name_only_in_a_doc_comment_is_not_imported(self):
        props = "export type P = {\n  /** Shows the Task. */\n  id: string;\n};"
        self.assertEqual(generate.shared_imports(props, ["Task"]), "")

class ReactTypes(unittest.TestCase):
    """A prop typed with one of React's own types compiles in a file that imports React as a namespace."""

    def test_names_reactnode_through_the_namespace(self):
        props = "export type P = {\n  addRow: ReactNode\n  legend?: ReactNode\n}"
        self.assertEqual(generate.react_qualified(props), "export type P = {\n  addRow: React.ReactNode\n  legend?: React.ReactNode\n}")

    def test_leaves_a_qualified_name_and_other_names_alone(self):
        props = "export type P = { a: React.ReactNode; b: MyReactNode; c: string }"
        self.assertEqual(generate.react_qualified(props), props)


if __name__ == "__main__":
    unittest.main()
