"""
Keeps the App Store's description the Play one, but for its sign-in sentence (#608).

Each language has Play's text, `mobile/assets/store/<lang>/full-description.txt`, and the App
Store's, `ios/description.txt` beside it, which names Apple's sign-in too. They are pasted into the
consoles by hand, so nothing else would notice a change made to one of them only.

Run with:  python3 -m unittest discover -s .github/scripts -p 'test_*.py'
"""

import pathlib
import unittest

STORE = pathlib.Path(__file__).resolve().parent.parent.parent / "mobile" / "assets" / "store"

SIGN_IN = {
    "en": ("You sign in with your Google account.",
           "You sign in with your Google account or your Apple Account."),
    "de": ("Du meldest dich mit deinem Google-Konto an.",
           "Du meldest dich mit deinem Google-Konto oder deinem Apple Account an."),
}


class StoreDescriptionsTest(unittest.TestCase):

    def test_the_app_stores_text_is_plays_with_apple_in_the_sign_in_sentence(self):
        for lang, (play_sentence, ios_sentence) in SIGN_IN.items():
            with self.subTest(lang=lang):
                play = (STORE / lang / "full-description.txt").read_text(encoding="utf-8")
                ios = (STORE / lang / "ios" / "description.txt").read_text(encoding="utf-8")
                self.assertEqual(play.count(play_sentence), 1)
                self.assertEqual(ios, play.replace(play_sentence, ios_sentence))

    def test_every_language_with_a_play_text_has_an_app_store_text(self):
        languages = {path.parent.name for path in STORE.glob("*/full-description.txt")}
        self.assertEqual(languages, set(SIGN_IN))

    def test_both_stay_within_the_stores_4000_characters(self):
        for path in STORE.glob("*/**/*description.txt"):
            if path.name == "short-description.txt":
                continue
            with self.subTest(path=path.relative_to(STORE)):
                self.assertLessEqual(len(path.read_text(encoding="utf-8").rstrip("\n")), 4000)


if __name__ == "__main__":
    unittest.main()
