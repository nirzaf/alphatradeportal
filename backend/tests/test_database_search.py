from app.platform.database.search import LIKE_ESCAPE, contains_pattern, escape_like


def test_like_patterns_escape_wildcards_and_the_escape_character():
    assert LIKE_ESCAPE == "\\"
    assert escape_like("50%_off") == "50\\%\\_off"
    # The escape character itself is doubled first so it cannot escape a
    # following wildcard that the user typed.
    assert escape_like("C:\\%") == "C:\\\\\\%"
    assert contains_pattern("tea") == "%tea%"
    assert contains_pattern("%") == "%\\%%"
