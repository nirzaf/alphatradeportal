"""Current purchase-rule normalization shared by reorder and draft restore."""


def normalize_quantity(
    requested: int, minimum: int, increment: int, maximum: int | None = None
) -> int | None:
    minimum = max(minimum, 1)
    increment = max(increment, 1)
    quantity = minimum + (max(requested - minimum, 0) + increment - 1) // increment * increment
    if maximum is not None:
        if maximum < minimum:
            return None
        valid_maximum = minimum + (maximum - minimum) // increment * increment
        quantity = min(quantity, valid_maximum)
    return quantity
