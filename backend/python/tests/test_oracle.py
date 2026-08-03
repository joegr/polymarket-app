"""Tests for the deterministic outcome mapping.

Run with:  cd backend/python && python -m unittest discover -s tests
"""

import unittest

from app.oracle import _outcome_from_scores


class OutcomeFromScores(unittest.TestCase):
    def test_default_condition_is_an_outright_win(self):
        self.assertEqual(_outcome_from_scores(2, 1, None), "YES")
        self.assertEqual(_outcome_from_scores(1, 2, None), "NO")
        self.assertEqual(_outcome_from_scores(1, 1, None), "NO")

    def test_explicit_win_condition(self):
        self.assertEqual(_outcome_from_scores(3, 0, "Argentina win"), "YES")
        self.assertEqual(_outcome_from_scores(0, 3, "Argentina win"), "NO")

    def test_draw_condition_is_not_treated_as_a_win(self):
        # The previous implementation had identical branches, so a "draw"
        # market resolved on the win condition instead.
        self.assertEqual(_outcome_from_scores(1, 1, "Match ends in a draw"), "YES")
        self.assertEqual(_outcome_from_scores(2, 1, "Match ends in a draw"), "NO")

    def test_loss_condition(self):
        self.assertEqual(_outcome_from_scores(0, 2, "Lakers lose"), "YES")
        self.assertEqual(_outcome_from_scores(2, 0, "Lakers lose"), "NO")
        self.assertEqual(_outcome_from_scores(1, 1, "Lakers lose"), "NO")

    def test_negated_conditions_are_not_swallowed_by_their_substrings(self):
        # "not lose" contains "lose"; "not win" contains "win".
        self.assertEqual(_outcome_from_scores(1, 1, "Argentina do not lose"), "YES")
        self.assertEqual(_outcome_from_scores(0, 1, "Argentina do not lose"), "NO")
        self.assertEqual(_outcome_from_scores(1, 1, "Argentina do not win"), "YES")
        self.assertEqual(_outcome_from_scores(2, 1, "Argentina do not win"), "NO")


if __name__ == "__main__":
    unittest.main()
