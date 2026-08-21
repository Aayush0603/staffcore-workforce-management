import {
  resolveEmployeeShift,
} from "../shiftResolution.service";

async function runAmbiguousShiftTest(): Promise<void> {
  console.log("========================================");
  console.log("AMBIGUOUS SHIFT ASSIGNMENT TEST");
  console.log("========================================");

  try {
    const result =
      await resolveEmployeeShift(
        9,
        "2026-08-12"
      );

    console.log("");
    console.log("RESULT");
    console.log("========================================");

    console.dir(
      result,
      {
        depth: null,
      }
    );

    if (
      result.status !==
      "AMBIGUOUS_SHIFT_ASSIGNMENT"
    ) {
      throw new Error(
        `Expected AMBIGUOUS_SHIFT_ASSIGNMENT, received ${result.status}`
      );
    }

    if (
      result.shift !== null
    ) {
      throw new Error(
        "Ambiguous shift assignment must return shift: null."
      );
    }

    if (
      result.message !==
      "Multiple active shift assignments found for this employee and date."
    ) {
      throw new Error(
        `Unexpected message: ${result.message}`
      );
    }

    console.log("");
    console.log(
      "AMBIGUOUS SHIFT TEST: PASSED"
    );
  } catch (error) {
    console.error("");
    console.error(
      "AMBIGUOUS SHIFT TEST: FAILED"
    );

    if (error instanceof Error) {
      console.error(
        error.message
      );
    } else {
      console.error(error);
    }

    process.exitCode = 1;
  }
}

runAmbiguousShiftTest();