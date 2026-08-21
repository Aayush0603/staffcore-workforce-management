import dotenv from "dotenv";

import {
  resolveMachineEmployee,
} from "./machineMapping.service";

dotenv.config();

async function runMappingTest(): Promise<void> {
  console.log("========================================");
  console.log("MACHINE EMPLOYEE MAPPING TEST");
  console.log("========================================");

  try {
    /*
     * Test 1:
     * Existing valid mapping.
     */
    console.log("");
    console.log("TEST 1: Valid mapping");

    const validResult =
      await resolveMachineEmployee(
        "2",
        "MOCK-X2008",
        "2026-08-05"
      );

    console.log(validResult);

    /*
     * Test 2:
     * Unknown machine user.
     */
    console.log("");
    console.log("TEST 2: Unknown machine user");

    const unknownResult =
      await resolveMachineEmployee(
        "999",
        "MOCK-X2008",
        "2026-08-05"
      );

    console.log(unknownResult);

    /*
     * Test 3:
     * Same machine user but different device.
     */
    console.log("");
    console.log("TEST 3: Unknown device");

    const unknownDeviceResult =
      await resolveMachineEmployee(
        "2",
        "UNKNOWN-DEVICE",
        "2026-08-05"
      );

    console.log(unknownDeviceResult);

    console.log("");
    console.log("========================================");
    console.log("MAPPING TEST COMPLETED");
    console.log("========================================");
  } catch (error) {
    console.error("");
    console.error("MAPPING TEST FAILED");

    if (error instanceof Error) {
      console.error(error.message);
    } else {
      console.error(error);
    }

    process.exitCode = 1;
  }


      /*
     * Test 4:
     * Date before mapping became effective.
     */
    console.log("");
    console.log("TEST 4: Before mapping effective date");

    const beforeMappingResult =
      await resolveMachineEmployee(
        "2",
        "MOCK-X2008",
        "2026-05-31"
      );

    console.log(beforeMappingResult);

    /*
     * Test 5:
     * Exact mapping effective date.
     */
    console.log("");
    console.log("TEST 5: Exact mapping effective date");

    const effectiveDateResult =
      await resolveMachineEmployee(
        "2",
        "MOCK-X2008",
        "2026-06-01"
      );

    console.log(effectiveDateResult);

    /*
     * Test 6:
     * Date while mapping is active.
     */
    console.log("");
    console.log("TEST 6: Active mapping date");

    const activeDateResult =
      await resolveMachineEmployee(
        "2",
        "MOCK-X2008",
        "2026-08-05"
      );

    console.log(activeDateResult);
    
}

runMappingTest();