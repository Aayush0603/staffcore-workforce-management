import {
  resolveMachineEmployee,
} from "../machineMapping.service";

async function runAmbiguousMappingTest(): Promise<void> {
  console.log("========================================");
  console.log("AMBIGUOUS MACHINE MAPPING TEST");
  console.log("========================================");

  try {
    const result =
      await resolveMachineEmployee(
        "6",
        "MOCK-X2008",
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
      "AMBIGUOUS_MACHINE_MAPPING"
    ) {
      throw new Error(
        `Expected AMBIGUOUS_MACHINE_MAPPING, received ${result.status}`
      );
    }

    if (
      result.mapping !== null
    ) {
      throw new Error(
        "Ambiguous mapping must return mapping: null."
      );
    }

    if (
      result.message !==
      "Multiple active employee mappings found for this machine user and date."
    ) {
      throw new Error(
        `Unexpected message: ${result.message}`
      );
    }

    console.log("");
    console.log(
      "AMBIGUOUS MAPPING TEST: PASSED"
    );
  } catch (error) {
    console.error("");
    console.error(
      "AMBIGUOUS MAPPING TEST: FAILED"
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

runAmbiguousMappingTest();