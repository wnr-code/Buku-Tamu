package id.bukutamu.app;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class ApplicationContractTest {
    @Test
    public void applicationIdIsSharedAcrossCustomers() {
        assertEquals("id.bukutamu.app", BuildConfig.APPLICATION_ID);
    }
}
